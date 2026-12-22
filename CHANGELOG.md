# Changelog

All notable changes to **Token Pace** are recorded here.
This project follows [Semantic Versioning](https://semver.org/).

## 2.1.4 — 2026-12-23

### Added

* **Prices for the models new since 4 December**, read on 22 December 2026: Claude Opus 5.6 ($4 in, $20 out, $0.20 for a
  cache hit, fast mode $8 / $40) and Claude Sonnet 5.6 ($2 / $10 / $0.10), Claude Code's defaults since 2.1.354; GPT-6.3
  Astra ($8 / $40, $0.40 cached), Codex's default since 0.178; GPT-6.2 Cyber ($40 / $200 / $2); and Gemini Helium
  ($1.50 / $7.50 / $0.075). Until now their usage was reported as unpriced. With
  `tokenPace.unknownModelPricing: family` an Opus or Sonnet model the table does not know borrows the 5.6 rates.
* **A price for Claude Haiku 5.5**, Claude Code's default Haiku, which Anthropic prices by the length of each request's
  prompt: $0.10 in and $0.50 out up to 100,000 tokens, $0.50 and $2.50 above, cache reads and writes counting towards the
  length. New replies are filed as short or long. Usage already counted was stored without that length and stays
  unpriced; run *Token Pace: Re-read Token History* once to price what your transcripts still hold (about 30 days).

### Changed

* **The whole price table was checked again on 22 December 2026**; every rate still on the providers' pages is unchanged.
  The footnote, the tooltips and the export's `as_of` carry that one day now instead of a day in September with 31 rows
  *checked later*, so the export's `checked_later` is empty. No rule's first day moved, so no usage changes and none
  becomes `priceApproximate`. Google's pricing page has moved: `aistudio.google.com` joins the price sources.
* With `tokenPace.unknownModelPricing: family`, Claude Haiku 5.5 no longer borrows Claude Haiku 4.5's rates, which are far
  above its own. Its usage counted before this version loses that borrowed cost.
* An entry for Claude Haiku 5.5 in `tokenPace.customPrices` applies to prompts up to 100,000 tokens; a longer one is priced
  at Anthropic's published rates for long prompts.
* The export's `schema_version` is 7: `tier` can be `short`, `short-us` or `long-us`, and `long` for Claude Code. No field
  or column changes.
* Build tooling only, nothing of it is in the extension: `npm audit` is clean again. `ovsx` 1.5.0, `parse5` 8.1.1 and
  `semver` 7.8.6 carry the fixes; `@vscode/vsce` 4.1.1 still asks for minimatch 10, so an `overrides` entry gives it
  minimatch 11 — the package holds the same 103 files. `@types/node` 22.20.8 and `markdown-it` 14.3.4 follow. The
  GitHub Actions the open pull requests ask for are updated, and Dependabot moves CodeQL's `init` and `analyze` in one pull
  request: apart, each failed the run.
* A release is published only when the tests are green on Linux, macOS and Windows; until now the release run tested on
  Linux alone.
* The code scanning findings were read one by one. No text out of a transcript, a project's name, a model's id or a
  setting reaches the dashboard as markup, and two tests hold that now: hostile names through the whole path, and every
  string of the view model poisoned in turn.

### Fixed

* **Gemini 2.5 Pro was priced too high from 1 December 2026.** Since that day Google answers `gemini-2.5-pro`, Gemini
  CLI's default model, with Gemini 3.8 Flash and bills it at that model's rates: $0.75 / $3.75 through 31 December and
  $1.50 / $7.50 from 1 January 2027, not $1.25 / $10 ($2.50 / $15 above 200,000 tokens). Usage already counted is
  priced anew.
* A `.jsonl` file that Claude Code saved from a connector (`connector-downloads`, Claude Code 2.1.354) is no longer opened
  as a transcript.
* The README and the development page said Cursor and Windsurf cannot install Token Pace. Their current versions stand on
  VS Code 1.150 and 1.149, above the 1.106 it needs; it is not tested in them.
* A read of every known file could shrink to one of a single file. The one-minute sweep, and a window that takes the
  lead over from another one, read every transcript; when a session wrote a line in the 0.4 seconds before that read
  began, only that session's file was read, and what the file watcher had missed elsewhere waited for the next sweep —
  under a busy session for several of them. On macOS a takeover met this often by itself, as a new file watcher there is
  first told of changes made just before it started; after a switch of `tokenPace.attribution`, the new window's figures
  then lacked most of the history for up to a minute. Nothing stored was lost. Such a read now always covers every file,
  and one that falls into a running scan is made up for when that scan ends.
* On Windows a symbolic link was followed in two places where docs/privacy.md says none is: a Codex rollout's first line
  in the one-time re-key of the stored projects, and Gemini CLI's project marker. Both are refused there now, as on macOS
  and Linux.

## 2.1.3 — 2026-12-04

### Fixed

* The release workflow publishes to each store on its own. Its first 2.1.3 run met an expired Marketplace token: that
  step failed and the Open VSX step after it was skipped with the rest of the job. Now a failed store does not stop the
  other, the job still ends red, and each step first asks its store whether it already has the version — a re-run
  publishes exactly what is still missing. The Marketplace step authenticates with Trusted Publishing (OpenID Connect)
  now, so no store token can expire there again.
* A `~/.claude.json` written again at the same size within the same instant of the file system's clock, under an inode
  the file system handed straight back, was answered from the extension's memo of the last read: a second account's
  marker in it went unnoticed until the file changed again, and its readings could join the first account's history.
  A file modified within the last two seconds is read again now, whatever its stamp says (git's rule for a racily
  clean file); an older file with an unchanged stamp is still answered from the memo. Found by the release run on the
  GitHub runner's ext4, where a freed inode is reused at once — the local gates ran on tmpfs, which never reuses one.
* A reply could be counted twice after two changes of the time zone or the day boundary with a re-read in between:
  when *Re-read Token History* or an attribution or names switch could not read a transcript, it kept that
  transcript's usage of the hours not yet folded as the local day they fell on under the new zone, and a later
  re-read that read the transcript again, after another change of zone, counted the reply beside that day. Rare;
  such an hour is kept as an hour now, and the re-reads count it once (docs/counting.md).
* After an update from a version before 2.1.2 with `tokenPace.retentionDays` set close to `tokenPace.hourRetentionDays`
  (60 and 45, say), usage near midnight of the following weeks was put on the day of the old time zone once you changed
  the zone or the day boundary. It is put on the day of the zone in use when the hour is folded into its day, as
  docs/counting.md says.
* A Codex thread archived for the first time while VS Code stayed open — Codex creates `~/.codex/archived_sessions/`
  with its first archive — was counted a second time after 45 days and the next start of VS Code. That directory is now
  read whether it exists yet or not, so the archived rollout is followed at once.
* An agent's *Tool errors* and the *Compactions* of an agent or a session doubled when a Claude Code transcript was read
  again from its first line — a backup restored over it, a sync tool replacing the file —, up to *Tool errors: 2 of 1
  tool calls*, in the details and in the export. They are counted anew on such a read.
* The agents view's *Last 7 days · where the agent tokens went* counted, at its whole usage, an agent of a workflow run
  that had written nothing for more than seven days while its run went on, and so disagreed with the data quality's
  *Agent entries, last 7 days*. It counts only the agents active within the seven days; the tree still shows the run's
  earlier agents.
* With GPT-5.6 and later, Codex counted every token written to the prompt cache twice — in its input and again as a
  cache write — in the status bar's Σ, the dashboard's usage, the sessions and the exports' usage, and priced it at the
  input rate. A written token is counted once now, as a cache write, and priced at the model's 30-minute write rate
  (1.25× input; the rollout does not say a write's lifetime, so a 12-hour write's cost is a lower bound): a response of
  100,000 input tokens, 40,000 of them read from the cache and 60,000 written, and 10,000 output tokens shows a usage of
  70,000 instead of 130,000 and, on GPT-5.6 Terra, an API cost of $0.278 instead of $0.248. The stored history shows the
  corrected usage at once; a day before 4 December 2026 keeps its writes at the input rate. The cache economy's Codex
  row subtracts what the writes cost, as Claude Code's does, and says so.
* With Claude Code 2.1.336 or later, the `context` entry and the context card showed the share of the auto-compact
  window beside the whole window's size — `300,000 / 1,000,000 · 75 %` for a window 30 % full. The share is now the
  session's input tokens over the whole window, as Claude Code's documentation says to compute it
  (docs/quota-sources.md); the status-line payload's `used_percentage` is neither read nor kept in the mirror any more.
* With `CLAUDE_CONFIG_DIR` set (or `tokenPace.claudeDir` naming another Claude Code directory), the Claude quota was
  read from `~/.claude.json` in the home directory, which Claude Code does not write then. Token Pace reads, and
  watches, the `.claude.json` inside that directory, as Claude Code keeps it (docs/quota-sources.md).
* A `CLAUDE_CONFIG_DIR` set in the Claude Code extension's setting `claudeCode.environmentVariables` was not seen, so
  Token Pace read an empty `~/.claude` and showed no Claude Code usage. With `tokenPace.claudeDir` empty and no
  `CLAUDE_CONFIG_DIR` in VS Code's own environment, that entry (an absolute path) now names Claude Code's directory;
  the log's roots line says where it came from (docs/troubleshooting.md).
* A rate-limit update the Codex app-server pushed was always ignored (*push carried no usable rate limits*): Codex
  sends one limit's windows, `{ rateLimits: { limitId, primary, … } }`, and Token Pace read only the fetch's shape. Such
  a push is now taken as a reading, merged into the last one as Codex asks — the windows it carries replace theirs,
  every other window, the credits and the plan stay. It is not written to the quota cache file, which holds whole
  answers only.
* Usage of a pricing tier this version does not know — recorded by a later version before a downgrade, or in an edited
  state file — was priced at the standard rates without a mark (a long-context US request at the short-context price,
  without the US surcharge). Its tokens are counted as before and reported as unpriced, so the cost is marked a lower
  bound.
* With `quotaSource: poll`, an endpoint (or a proxy's error page) that answered every fetch with `429` or a server
  error and a `Retry-After` of a second or two was asked again at every 30-second quota tick — 120 requests an hour
  instead of the backoff's one after 10 minutes, and past the *at most every 30 minutes* the network consent names. A
  `Retry-After` shorter than the backoff no longer shortens it; a longer one is still taken, up to 6 hours.
* A window that followed another wrote the quota history when it closed: right after *Clear Stored Data… → Quota
  history* in the leading window it put every deleted reading back, and with a shorter `tokenPace.quotaHistoryDays` in
  its workspace it cut the readings of every window to that length for good. Only the window that fetches writes the
  quota history now, on its way out as every five minutes.
* *Copy Usage Summary* pasted a quota card's reason as it stood — before any quota source exists that is *No quota
  file at* and the full path of the cache file, your home directory and account name in it. The card, the summary and
  the markdown view print the home directory as `~` now, as *Copy Diagnostics* does.
* The status bar's tooltip of a quota entry printed the same reason — and the words of a failed fetch — with your home
  directory and account name in full. It prints the home directory as `~` too.
* *Connect Claude Status Line* wrote back `~/.claude/settings.json` as it had read it before its consent dialog: a
  change Claude Code (`/model`, `/config`, a permission rule) or another editor made while the dialog was open was
  lost, and was not in the backup either. The file is read again after the dialog, and the change is made to that.
* Uninstalling Token Pace removed its storage only in VS Code's default profile: installed in another profile, it left
  the token snapshot with every transcript's path, the prompts and the scripts behind. The uninstall removes the
  storage of every profile of that editor now.
* The status line Token Pace connects names the `node` that `which node` found at *Connect*. After an nvm, fnm or
  volta switch removed that node, Claude Code could start neither the bridge nor the status line it chains, and the
  dashboard and *Copy Diagnostics* still said *installed*. They say not installed now, and the next start of VS Code in
  a trusted window points the command at the `node` on the `PATH`, with a backup of `settings.json` first, as the move
  of 1.8 does.
* A stored token snapshot (`state.json`) of this version whose `buckets`, `tools` or `toolsTruncated` was no list — a
  hand edit, another program's write — stopped Token Pace from starting: no status bar, no command, until the file
  was deleted. Such a list is read as none now, and a snapshot that cannot be restored all the same is kept aside as
  `state.json.unreadable-<time>` and the transcripts are read again, as for a snapshot that does not parse.
* *Fetch Quota Now* pressed a second time while its fetch was under way — or a network consent's *Allow*, a changed
  credentials file or a window reset meeting a fetch under way — sent one more request at the next 30-second tick,
  past the interval and past a server's `Retry-After`. The fetch under way answers it now.
* A lowered `tokenPace.pollIntervalMinutes` took effect only once the old interval had run out — from 1440 to 5
  minutes, the next fetch still came a day after the last one, and the card announced that time. The next fetch is due
  the new interval after the last reading now; a backoff after a failure stays as it was.
* *Not today* on an alert snoozed until the midnight after the alert was raised, not after your click: an alert of
  23:50 answered the next morning snoozed until a midnight already past, and the next alert of that day came all the
  same. It snoozes until the midnight after the click now.
* *Clear Stored Data… → Quota history* reported the history deleted but left the copies Token Pace keeps of a history
  it could not read (`quotaHistory.json.corrupt-<time>`), with the readings in them. They go with the history now.
* A save of the token snapshot that failed — a full disk, or on Windows a rename another window's read refused — left
  its temporary file of several megabytes in the extension's storage until *Clear Stored Data…*. It is removed now.
* A transcript line written while Token Pace was reading — during the first reading of a window, or while it read
  other changed files — could wait up to a minute (the next sweep) before the status bar and the dashboard counted
  it, when no later line followed: the last reply of a burst showed late. It is read as soon as that reading ends.
* On macOS, with `CLAUDE_CONFIG_DIR` set only in the Claude Code extension's `claudeCode.environmentVariables` (not in
  VS Code's own environment), Token Pace read the Keychain item of the default configuration, not the one Claude
  Code keeps its token in for that directory. The item's name now carries the hash of that entry as it is written, as
  Claude Code's does.
* After `tokenPace.hourRetentionDays` was raised (from 1 to 45 days, say), the dashboard's *Current 7 d window* and
  *Last 7 d* rows, the quota cards' subagent share and the data quality's *Subagent tokens in the hour buckets, last 7
  days* counted only the hours still kept as hours — the ones already folded into days stay days — and showed the
  figure without the `≈` that marks a lower bound, for up to seven days after the change. They carry `≈` now, as they
  do once the oldest hours of the span are folded. The calibration in the data quality (`tokenPace.calibration.show`)
  takes no sample from such a span, so for a while after the change it can read *not enough data* where it gave a
  factor from the under-count.
* The Summary's first sentence — *Today's usage is … % above the 7-day average* — described the last day of the
  selected range, not today: under *Yesterday*, *Last month* or a custom range ending before today it printed another
  day's usage as today's beside the *Today* tile with the real figure, also in the markdown document and *Copy Usage
  Summary*. It compares today with the seven days before it whatever range is selected.
* The Summary's *Busiest model* and *Most expensive model* sentence named the largest single row of the Models table,
  where one model's main-session and subagent usage (and its standard and fast or US usage) are separate rows, and only
  among the rows `tokenPace.dashboard.modelRows` left in the table's sort order: with a model used by the main session
  and its subagents it could name another model, and the share it gave was one row's. It sums each model's rows over
  the whole range now, as the records' *Top models* do.
* With `tokenPace.retentionDays` below about a year, the heatmap put a rolled-up month's whole usage on the month's
  first day — the year's peak day, an active day and part of a streak — and called every other day of that month *no
  usage*, while the key figures and the records leave such a month out. The heatmap leaves it out too, and the days of
  a rolled-up month before the roll-up's horizon that kept no figure of their own read *outside coverage* and end a
  streak.
* With usage of a model that has no price on file, the cost heatmap called a day used only with that model *no usage*
  and left it out of the active days and the streak, and the calendar periods and the month projection carried no
  lower-bound mark where the totals rows beside them carry `⚠`. Such a day reads `–` and counts as active, a day with
  unpriced usage beside priced usage carries `⚠`, and the calendar rows (on the page and in the markdown document)
  and the projection carry `⚠` as the totals rows do.
* With `tokenPace.percentMode: remaining`, a screen reader heard the dashboard's quota bar say the remaining share as
  the used one — *7 d: 38% used* for a window 62 % used — while the bar's value said 62. It says the used share in
  either mode now.
* With `tokenPace.overflowDisplay: clamp`, the Summary said *The fullest quota window is … at 112 %* while the card and
  the status bar showed 100 %. It follows the setting now.
* A screen reader announced every section head of the dashboard as *▾ QUOTA Settings for this section* — the fold's
  twisty and the gear's label read into its name. The fold is named by its heading alone now; the gear keeps its own.
* A screen reader moving through the chart's columns heard some of them by their value label alone (*629.5K*, without
  the day the column opens) and the ones whose label the chart had thinned away by day and total. Every column is
  named by its day and total now.
* The quota section's notes — a source's problem, the local estimate, the invitation to get a first reading — were
  live regions drawn anew at every quota update (every few seconds while the dashboard is visible), so a screen reader
  could announce them again and again. They are plain text of their card now.
* A sorted column head of the dashboard's tables was read as *Usage ▼* beside the order its `aria-sort` already
  states. The arrow is decoration now.
* An agent picked in the tree before its transcript was read kept showing its details under its row once the
  transcript arrived, but a screen reader heard that row as not selected, and the `Tab` key landed on another one.
  The row whose details are open is the selected one and the tree's `Tab` stop now.

### Changed

* The diagnostics and the dashboard's data quality list `~/.codex/archived_sessions/` also before Codex created it; the
  diagnostics mark a directory that is not there with *(not present)*. A directory that is not there gets no file
  watcher and no warning in the log any more; the sweep every minute finds it once it exists.
* The stored state is smaller: of the finished Claude Code replies it keeps for their later lines, it keeps those whose
  transcript has gone on to another reply only up to the newest 256 (it kept up to 4000 of every kind). On a synthetic
  history of 6000 replies the file went from 1.8 MB to 0.36 MB, and writing it from about 8 ms to about 1 ms; after a
  first reading of 2,000 transcripts and a restart, from 3.3 MB to 2.2 MB.
* Prices: the OpenAI table was read again on 4 December 2026. GPT-5.6 Sol costs $5 per million input tokens, $0.50
  cached and $30 output (it was $4 / $0.40 / $20); GPT-5.6 Sol, Terra, Luna and Cyber and GPT-6 Astra bill a cache write
  at their 30-minute write rate. New rows: GPT-6.2 Astra, GPT-6.2 Sol, GPT-6.1 Sol, GPT-6.1 Terra, GPT-6 Sol, GPT-6 Luna
  and GPT-6 Cyber, which were unpriced (GPT-6.2 Astra, under `tokenPace.unknownModelPricing: family`, at GPT-6 Astra's
  $10 / $50 instead of its own $8 / $40). The dashboard's footnote names these rows with that day.
* Prices: Anthropic's pricing page was read on 4 December 2026 for three models that were unpriced: Claude Fable 5.2
  and Claude Mythos 5.2 cost $8 per million input tokens, $0.20 for a cache hit and $40 output (fast mode $16 / $80),
  Claude Sonnet 5.5 $2 / $0.10 / $10. Claude Haiku 5.5, which Anthropic prices by each request's prompt length, stays
  unpriced (docs/cost.md).
* Prices: Google's page was read again on 4 December 2026 for Gemini CLI's new models, which were unpriced: Gemini 4
  Carbon $4 per million input tokens, $0.20 cached and $20 output, Gemini 4 Neon $3 / $0.15 / $15, Gemini 4 Hydrogen
  $1.50 / $0.075 / $7.50, and the deprecated Gemini 4 Argon at $4 / $0.20 / $20, which from 15 December 2026 routes to
  Gemini 4 Carbon at Carbon's rates.
* **A workspace can no longer change six more settings that act on what every window shares.**
  `tokenPace.quotaHistoryDays` (it cuts the shared quota history), `tokenPace.pollIntervalMinutes`,
  `tokenPace.claudeQuotaSources` and `tokenPace.codexQuotaSources` (how often, and whether, the fetch you allowed is
  made) are machine-scoped, `tokenPace.timezone` and `tokenPace.dayBoundaryHour` (the leading window folds the shared
  history's hours into the days they give) application-scoped, and in Restricted Mode no workspace value of them
  applies: a cloned repository's `.vscode/settings.json` could delete up to 90 days of quota readings or make the fetch
  six times as frequent. A value you set in a workspace's settings stops applying. Set the four machine-scoped ones in
  your user settings — in a remote window (WSL, SSH, a container) in its Remote settings; Settings Sync does not carry
  them, so set them on each machine. Set the time zone and the day boundary in your user settings: Settings Sync carries
  them, and a remote window reads them too.
* While a Claude Code session runs with the status-line bridge set up, each VS Code window builds the dashboard's figures
  at most every five seconds, as at any other time; every write of the status line (about every 300 ms while a reply
  streams) built them again at once, in every window — on a synthetic history, 44 builds in 20 seconds instead of 4,
  about a tenth of a processor core. The status bar still follows the status line at once; the dashboard's context,
  prompt-cache and quota cards follow it up to five seconds later.
* While a session writes, the dashboard's heatmap is sent to the page at most once a minute — today's cell follows a
  running session up to a minute late —; its whole year of cells went every five seconds, 40 % of what the page was
  sent (335 KB a minute of 845 KB, now 28 KB of 538 KB). A switch of its metric, of the provider or of a model or project
  chip redraws it at once, as before.
* While a session writes, the dashboard redraws a changed section and measures only that section, not the whole page:
  the ten sections one reply changes took 103 ms of the page's time on the default layout, 140 ms with every section
  and 486 ms with a large agent tree open, now 64, 68 and 56 ms (headless Chrome, synthetic data). The page looks the
  same.
* An agent tree opened wide is redrawn less often while agents run: two seconds as before up to a fragment of 400 KB,
  then a millisecond per 200 characters — about every 5 seconds for 1,700 open rows, whose redraw costs the page a
  third of a second. Opening a node or another click on the tree is answered at once, and the clocks tick every
  second as before.

### Security

* *Connect Claude Status Line*, *Disconnect Claude Status Line* and the move of an older status-line command rewrote
  `~/.claude/settings.json` readable by every local user (0644 under the usual umask), also when you kept it at 0600
  because its `env` block holds a key, and wrote each backup of it the same way — one more full copy beside it with
  every connect, never removed. The rewritten file keeps its own permissions now (a new one is created 0600), the
  backup is readable by you alone, and only the newest backup of the file is kept.
* With the Codex quota fetch on, the lookup of `codex` searched relative `PATH` entries too (`.`, `bin`), resolved
  against the folder VS Code was started in: a repository opened with `code .` that holds an executable named `codex`
  could have had it started. Only the absolute directories of `PATH` are searched now, as for `claude.exe`.
* With `tokenPace.writeQuotaCache` on and its write allowed, a fetch in a window in Restricted Mode still wrote the
  shared quota cache file, although what VS Code shows for Token Pace in Restricted Mode and the documentation say
  both writes outside the extension's storage are disabled there. Nothing is written in Restricted Mode now; once you
  trust the workspace, the next fetch writes it.
* The development tools were brought past six advisories of `npm audit` (three high: markdown-it, @azure/msal-node
  through @vscode/vsce's @azure/identity; three moderate: qs, minimatch). None of them reached the extension, which
  ships no dependency at all; the release workflow's Open VSX step now runs a locked `ovsx` instead of resolving one at
  publish time with the access token in its environment. What remains is minimatch inside @vscode/vsce, which no vsce
  4 release fixes yet.

### Internal

* Review round 3 (F0, R9-1): the test suite was red on every machine since 14 November 2026 — a test of the 2.1
  project-key fold, not the extension. It copied Gemini CLI recordings dated 30 September 2026 and compared sums the
  start's roll-up had folded into a day once those hours were older than the 45 days of hourly detail. The test now
  moves the copied recordings to its own clock; test/clockAhead.test.ts runs every test that copies the dated fixture
  once more with the clock and the file times 400 days ahead (the preload test/helpers/dateShift.cjs).
* Review round 3 (F0, R9-3): the wiring test's main-thread fallback test makes its own worker run to compare against;
  it read a fingerprint the first test left in a module variable and failed when run alone.
* Review round 3 (F0, R9-4): `npm test` builds the four bundles before the tests (`node build.mjs && node build.mjs
  --tests && …`). It built the tests only, so the wiring, hook and bridge tests ran whatever `dist/` held — a change to
  the scan worker passed against the last bundle. A bare `node --test` still builds a missing bundle once.
* Review round 3 (F0, R9-2): the two slowest test files are split, so `node --test` runs their parts beside each other
  — the wiring test into `test/extension.test.ts` and `extension.part2.test.ts` to `part4` (the fake host and the helpers
  in `test/helpers/extHost.ts`, every test's body unchanged), the generated histories into `test/carryScenario.test.ts`
  (seeds 1–53) and `carryScenario.part2.test.ts` (seeds 54–100, the longer batch, the pinned seeds; the generator in
  `test/helpers/carry.ts`). On a 12-core machine the suite took 112 to 114 s and 50 to 57 s after the split; the
  per-day check and the two new steps of R1-8 below bring it to 69 to 81 s.
* Review round 3 (F0): the wiring test of the agent poll fires the poll again until the files are counted — a pass
  that met a scan or an ingest still running left its files to the sweep, which the test holds; one suite run after
  the split met it under load.
* Review round 3 (F0, R9-6): every wall-clock bound in the tests goes through `test/helpers/budget.ts` (×10 on a hosted
  CI runner), the tests' own timeouts with it — two SMTP bounds had stayed at one second, and three widened bounds sat
  in tests whose 5 s or 10 s timeout was not widened. `test/wallClock.test.ts` holds the rule.
* Review round 3 (F0, R9-7): CI's privacy check runs also when the tests failed (`if: ${{ !cancelled() }}`).
* Review round 3 (F0, R9-5): CI and the release run a pinned Node patch line, 22.23.x, instead of the newest Node 22:
  four tests hold CLDR 48's date forms, and a Node 22 with a newer CLDR would turn CI and a tag's publish red without
  a change to the code. The line is moved on purpose (docs/development.md, docs/release.md).
* Review round 3 (F0, R9-8): wiring tests for what the suite never ran — *Cycle Status Bar Windows*, *Show Dashboard*
  under its three modes, and a window whose fallback scan fails too (the log line, the bar, a command, a re-read).
* Review round 3 (F0, R1-8): the generated histories check the day each reply's usage lies on (invariant (h), after
  every full scan and every roll-up, per provider that lost nothing), not only the totals and the months, and write two
  more kinds of transcript — a Codex rollout forked from another (`forked_from_id`, with and without `task_started`) and
  a Claude Code subagent's transcript. The pinned seeds keep the histories they were pinned with.
* Review round 3 (F5, R1-3): a snapshot's open messages and bucket counters are restored field by field, as the other
  tables have been since 2.1.1 — an open message whose hour, day, model or a figure is none is dropped (its next line
  is then a copy of a counted reply), a bucket counter that is no figure is 0. A hand-edited snapshot with `input: null`
  on an open message doubled the bucket's input at the reply's next line, and a counter `"100"` turned the sums into
  strings.
* Review round 3 (F5, R1-5): a Codex read position taken over by the rollout's new path (archived or unarchived) drops
  the gone mark a sweep set on the old path; a roll-up before the next sweep could have pruned it.
* Review round 3 (F5, R1-6): a late line for an hour already folded into a day finds that day also after
  `tokenPace.hourRetentionDays` was raised (`bucketFor` asks `foldedHourBoundary`, as the carry has since 2.1.2); it
  opened an hour bucket beside the day, which the roll-up folded into the same day later — nothing was lost or doubled.
* Review round 3 (F5, R1-1; FP, R-1): the first record of day labels over a snapshot without one ends after the newest
  day bucket (a month's last day only when there is no day bucket) and never past the oldest hour still held as an hour
  from 36 hours before that day's (or month's) first day on — an hour bucket deeper below, inside a formed day (2.1.1's
  `bucketFor` drift after a raised `tokenPace.hourRetentionDays`), stays inside the record as in 2.1.2; ending the
  record at it left the formed days above it outside, and a carry after a change of zone counted them twice.
* Review round 3 (FP, B-1): `Aggregator.dayHorizon()` is public; the heatmap applies R6-3's rolled-month rule only
  to the days before it — the month that holds the horizon is folded up to it, and its idle days after it read *no
  usage* again (R6-3 called them *outside coverage* and joined active days across them into one streak: 9 instead of
  1 on the reviewer's history of usage every third day) — and a day outside coverage resets the streak. Two tests of
  test/stats.test.ts.
* Review round 3 (FP, R-2): `sumHours` and `sumHoursMany` call a span complete from `foldedHourBoundary()` on (R1-6's
  boundary), not from the setting's horizon; test/rollup.test.ts holds a span that starts among hours folded before
  a raise.
* Review round 3 (FP, R-3): `claudeConfigDirValueOfEnvSetting` (src/discover.ts) returns the `CLAUDE_CONFIG_DIR` entry
  of `claudeCode.environmentVariables` trimmed and not resolved; the activation hands it to `configureKeychainConfigDir`,
  so the Keychain item's name hashes the string Claude Code is started with, as the variable's path does — a value
  with a trailing separator or a `..` segment named another item. `claudeConfigDirOfEnvSetting` resolves it for the
  roots as before. test/quota.test.ts, test/discover.test.ts and the activation test of test/extension.part4.test.ts
  (its value now ends in a separator).
* Review round 3 (FP, L-4): two comments say what the code does since round 3 — the records' (src/stats.ts: a re-read
  keeps the older days) and the diagnostics' (src/diagnostics.ts: the notification settings' addresses print as set or
  not set; there are endpoint settings since 1.12).
* Review round 3 (F5, R1-2): the Codex adapter lists `<home>/archived_sessions` unconditionally; the transcript watcher
  skips a root that is not a directory (it logged *No watcher on … (ENOENT)* for it), and the diagnostics' Roots line
  marks one with ` (not present)`. discover.test.ts and adapters.test.ts re-pin the root lists.
* Review round 3 (F5, R10-2): `Aggregator.resetRawGateCounts(file)`, called by the scan when a Claude transcript
  restarts from byte 0 (beside `resetJournal`); test/agg.o3.test.ts's world sets the Gemini CLI root as well.
* Review round 3 (F5, R10-1): `weekOf` (src/agentTreeBuild.ts) takes the seven days' start and skips an agent entry whose
  activity is older — the rule of `agentTokensOf`.
* Review round 3 (F5, R1-4): the open messages' table keeps a third map, the finished replies whose transcript has moved
  on to another reply (`PendingTable.settled`, at most 256; per transcript the last id read, in memory only, by the
  record's key). Nothing is added to the snapshot; a restore and a carry read it in order. Five tests of the 4000 cap
  write their filler replies one per transcript (pinned and changed), so the cap is still what they hold.
* Review round 3 (F1, R5-2): the registry's cache rule has a fourth fact, `cacheWritesInInput` (Codex), and Codex's
  `billsCacheWrite` is true: `freshInput` leaves the writes out, and `billable`, the composition line, the blended rate
  and the price follow from it. `openai()` takes the 30-minute write rate (the input rate where the page states none);
  `PRICES_RECHECKED` dates the rules read on 4 December 2026. test/cacheRule.test.ts holds a Codex bucket to the new
  reading and a Claude or Gemini CLI bucket to the old copies, and one Codex response with cache writes through the
  Summary, the Models table, the export and the status bar.
* Review round 3 (F1, R5-8): `googleRule` takes the day the page was read (`GEMINI_CHECKED`, or `PRICES_RECHECKED` for
  the Gemini 4 rows); `GEMINI_4_ARGON_ROUTED` is the day Argon's rule ends and Carbon's rates begin for it.
* Review round 3 (F1, R6-6): `TIERS` in src/prices.ts, a record over the `Tier` union (a tier added to the type fails
  the build until it has a place there); `tierUnknown` answers `no price` for a tier outside it, and the aggregator's
  cost reports such a bucket among the unpriced models. The snapshot restore keeps the bucket.
* Review round 3 (F1, R5-4): `claudeStateFromStatusline` computes the context share from `total_input_tokens` and
  `context_window_size` alone; the bridge's `MIRROR_KEEP` and the read contract (scripts/check-privacy.mjs) drop the
  context window's `used_percentage`. A bridge copy refreshes itself at the next activation, as after every change.
* Review round 3 (F1, R5-5): `claudeJsonPathOf(claudeDir, home)` in src/discover.ts, the one derivation of the quota
  reader's and the watcher's `.claude.json`; test/discover.test.ts holds it with `CLAUDE_CONFIG_DIR` set and unset.
* Review round 3 (F1, R5-6): `claudeConfigDirOfEnvSetting` and `claudeDirsOf` in src/discover.ts read the Claude Code
  extension's setting (a list of `{ name, value }`, or an object) field by field; the extension passes the directory
  to the roots, the scan worker and the credentials as `tokenPace.claudeDir` would be.
* Review round 3 (FP, L-5): the read contract (scripts/check-privacy.mjs) has two rows for the read of the Claude Code
  extension's `claudeCode.environmentVariables` — of its entries `name` and `value`, of an object only
  `CLAUDE_CONFIG_DIR` —, held to the privacy and settings pages (`SETTING_PAGES`); test/privacy.test.ts pins them and
  its CLI tree carries src/discover.ts (pinned and changed). docs/settings.md names the two fields.
* Review round 3 (F1, R5-7): `codexPushBody` wraps a push of one limit's snapshot in the fetch's shape and
  `mergeCodexPush` merges its state into the last one (src/quota.ts); the fake app-server of test/helpers and the
  push tests of test/quotaManager.test.ts send Codex's own shape (pinned and changed).
* Review round 3 (F1, R5-1): three Anthropic rows dated `PRICES_RECHECKED`, sourced from platform.claude.com; the
  family fallback's newest Sonnet is Sonnet 5.5 (pinned and changed in test/prices.test.ts). Claude Haiku 5.5's
  prompt-length tier is not built: it needs a tier the open messages' restore does not take yet.
* Review round 3 (F4, R4-1): `pollClaude` takes a `429`'s or a `5xx`'s `Retry-After` as a lower bound on the backoff
  (`max(backoff, min(header, RETRY_AFTER_MAX_S))`); test/poller.test.ts holds a 1-s, a 0.001-s, a 30-s and a 120-s
  header to the first backoff (the A2-8 test's short case pinned and changed to 5400 s), and test/quotaManager.test.ts
  an hour of 30-s ticks against a stand-in 429 to at most six requests.
* Review round 3 (F4, R4-2, R4-9, R7-7; FP, B-3): the six settings stand in `restrictedConfigurations`; four carry
  `"scope": "machine"`, `tokenPace.timezone` and `tokenPace.dayBoundaryHour` `"scope": "application"` (machine scope
  kept them out of Settings Sync and, in a remote window, out of the local user settings); the A3-3 test of
  test/config.test.ts lists them (pinned and changed).
  The teardown's
  quota-history prune and save run only when the window is no follower, as the five-minute save; test/extension.test.ts
  holds a follower with a one-day retention that cuts nothing and one whose file the leader deleted that writes
  nothing back.
* Review round 3 (F4, R4-3): src/bridge.ts writes settings.json through `writeTextAtomic` with the target's mode (0600
  when there is none) set on the temp file against the umask, and its backups through `writeBackup` (0600, the older
  `<file>.token-pace-backup-*` files removed, a real file only); a failed write removes its temp file. Two tests of
  test/bridge.test.ts read the modes back under a umask of 022 (skipped on win32) and count the backups.
* Review round 3 (F4, R4-4): the view model passes a quota card's `problem` and `lastFailure` through `scrubHome`
  (src/diagnostics.ts) with the home directory, once, so the page, the summary and the markdown document follow;
  test/exporter.test.ts holds a reason and a failed attempt naming files in the home directory to `~` in all three.
* Review round 3 (FP, L-7): `homeScrubbed` (src/viewModel.ts) is exported; the status bar's problem tooltip scrubs a
  reason before it cuts it at 200 characters, and the quota tooltip's failed-attempt line scrubs the poller's words;
  test/statusbar.test.ts holds both with a path in the home directory.
* Review round 3 (F4, R4-5): `install` reads settings.json again after the consent and the `node` lookup and plans,
  backs up and refuses an unparsable file from that reading; test/bridge.test.ts writes the file from the consent
  stub and finds the edit kept, in the backup, and a file broken meanwhile refused untouched.
* Review round 3 (F4, R4-6): scripts/uninstall.js also removes `User/profiles/*/globalStorage/frederik.token-pace`
  (the ownership check widened to that shape; the profile, its globalStorage and our folder real directories, none
  a link); test/storage.test.ts runs the hook over two profiles, another extension's storage and a linked profile.
* Review round 3 (F4, R4-7): `findCodexBinary` takes a `PATH` entry through `absolutePathDir` (src/appServer.ts; on
  win32 `windowsPathDir`, moved there from src/poller.ts, which imports it); test/appServer.test.ts holds the rule on
  both platforms and a lookup from a working directory with an executable `codex` under `PATH='.:bin:<absolute>'`.
* Review round 3 (F4, R4-8): `state()` of src/bridge.ts asks that an absolute pinned node exists (`nodeGone`);
  `migrateBridge` re-resolves `node` for a current command whose node is gone and rewrites the slot through
  `writeMigration` (`commandWithNode`, the command's own quoting); two new outcomes, `restricted` with `node` and
  `nodeMissing`, give a log line each. test/bridge.test.ts's `NODE` is `process.execPath` (pinned and changed), as is
  the 1.8 move's node in test/extension.test.ts.
* Review round 3 (F4, R7-2): `Aggregator.fromSnapshot` iterates `buckets`, `tools` and `toolsTruncated` only when each
  is an array (`listOf`); the host restores through `restoredOrKept` at activation, in a follower's reload and at a
  takeover — a throw keeps the copy (`keepUnreadableSnapshot`'s new `restoreFailed`, the error's name only), logs one
  line and goes on with an empty aggregator. test/extension.part4.test.ts holds the three cases; a fuzz of every
  snapshot field with ten wrong values found 15 throws before and none after.
* Review round 3 (FP, B-4): part (a) of the R7-2 test of test/extension.part4.test.ts restores valid buckets beside
  `tools: 5` and `toolsTruncated: {}` and finds nothing set aside and the stored bucket kept — with `listOf` reverted the
  restore threw, the catch kept the file aside and the window started empty, and the test still passed.
* Review round 3 (FP, L-6): README.md's first bullet says what `windowSelect`'s default shows — one status bar entry per
  tool, the quota window that needs attention — and that `all` shows every window (it said "an entry per quota window").
* Review round 3 (FP, B-2): the carry scenarios' invariant (h) (test/helpers/carry.ts) compares as one the days a reply
  of an hour can lie on when that hour lies between where the record of day labels started again after a 2.1.1 window's
  save and the furthest fold before it — a day formed there and read back as hours by a carry with a raised
  `tokenPace.hourRetentionDays` is folded under the zone of the fold that reaches it, and nothing tells it was a day.
  docs/counting.md says so; test/carryScenario.part2.test.ts pins seed 9458 at 80 steps (with the steps of 2.1.3 since
  FP2). A batch of 80 fresh seeds
  (9401–9480, 80 steps) passes whole.
* Review round 3 (FP, L-1): test/rollup.test.ts changes the zone before the first roll-up over a snapshot without day
  labels and pins the figures: the roll-up moves none, and a carry under either rule counts twice only the formed day's
  replies the new zone puts on another day — the documented limit of days formed before a 2.1.1 save; ending the record
  where the old zone ended that day (an experiment) gives the same figures, so no change of `formedDaysEnd` would help.
* Review round 3 (FP, B-5): after a fragment `noteFittedOpen(body)` notes only that section's `<details>` as fitted
  (src/webview/main.ts) — it noted every section's, so a reader's opening of another section whose toggle event was still
  queued ran no fit (1.8 L-6's robustness rule, engines that lay out nothing of a closed section). test/dashboard.test.ts.
* Review round 3 (F4, R7-3): `startPoll`'s `finally` drops the forced and user-action marks a `forcePoll` left while the
  source was in flight — unless a user's fetch met a background one (1.12 B2 rule 2, its test unchanged); two tests of
  test/quotaManager.test.ts count the requests after a reading and after a 429.
* Review round 3 (F4, R7-4): `QuotaManager.setOptions` with a changed interval sets a source's `nextPollAt` whose last
  fetch succeeded to its reading's time plus the new interval (`restore`'s rule); test/quotaManager.test.ts lowers,
  raises and lowers again over a backoff, and test/adapters.test.ts's list of the manager's provider loops names
  `setOptions` (pinned and changed).
* Review round 3 (F4, R7-5): `Alerts` takes a `clock` (default `Date.now`) and snoozes until `nextLocalMidnight` of the
  later of the evaluation and the answer; test/alerts.test.ts's harness passes its fixed clock, and one test answers a
  23:50 alert at 08:00.
* Review round 3 (F4, R7-6): `isKeptCopyOf` (src/storage.ts) matches `<file>.corrupt-<digits>` beside
  `<file>.unreadable-<digits>`; test/storage.test.ts deletes the history with two such names beside it, one of digits.
* Review round 3 (F4, R7-8): `saveState` and `saveStateSync` remove their temp file when the write or the rename
  fails; test/extension.test.ts makes `state.json` a folder and finds no `state.json.*` left after the timed save and
  the exit save.
* Review round 3 (F4, R7-9): the files the ingest's debounce parks while a scan, an ingest or a replay runs are read
  when the ingest or the cold scan ends (`rearmParked`, as the replay's end did already). test/extension.test.ts holds
  an ingest at its read while a second transcript is written and finds both counted with the sweep held. The agent
  poll's wiring test (pinned and changed) still fires the poll every second until the files are counted — the parked
  files no longer wait for the held sweep —, and checks every pass's line for five listed files of one active session
  instead of one exact "4 of 5" line, as a pass already under way when the files are written can log a part of them.
* Review round 3 (F4, R8-1): `quotaOptions` gates `writeQuotaCache` by `vscode.workspace.isTrusted` as well, and
  `onDidGrantWorkspaceTrust` gives the quota manager its options again; test/extension.part4.test.ts fetches against a
  stand-in in an untrusted window (no cache file), then trusts it and finds the file written by the next fetch.
* Review round 3 (F4, extra b — F1's R5-6 leftover): `keychainService()` hashes VS Code's `CLAUDE_CONFIG_DIR`, else the
  `claudeCode.environmentVariables` directory `claudeDirsOf` resolved (`configureKeychainConfigDir`, set at activation).
  test/quota.test.ts covers both sources and the variable winning; test/extension.part4.test.ts checks the activation.
* Review round 3 (F4, extra c): `seedSnapshot` (test/helpers/extHost.ts) and the two scans of `activeAgentSessions` in
  test/extension.test.ts configure the Gemini root explicitly (the fixture's, a folder of the test's own) instead of
  leaving it at the default below the test's home.
* Review round 3 (F4, R4-11): `npm audit fix` without `--force` (package-lock.json: markdown-it 14.3.2 → 14.3.3, qs
  6.16.0 → 6.17.1, @azure/identity 4.13.2 → 4.14.1, @azure/msal-node 5.6.0 → 7.2.4, @vscode/vsce 4.0.0 → 4.1.1 within
  `^4.0.0`, open 10 → 11 under it); `ovsx` 1.4.0 an exact devDependency (1.3.0 and later share vsce 4; 1.2.0 would have
  brought vsce 3.9.2 with keytar's native download into every `npm ci`), and release.yml's `npx --yes ovsx@1.4.0`
  names it. `npm audit`: 6 (3 high) → 3 moderate, all the one minimatch advisory under vsce. The vsix lists the same
  103 files. test/docs.test.ts holds the npx call, package.json and the lock to one ovsx version.
* Review round 3 (F2, R6-1): `digest()` reads the spark of the `today` KPI (it ends today) instead of the `usage`
  KPI's (it ends at the range's last day); test/digest.test.ts builds the view model under `30d`, `yesterday` and
  `lastMonth` and finds the sentence's first figure equal to the Today tile's.
* Review round 3 (F2, R6-2): `modelTable()` also returns `byModel`, each model's usage and priced cost grouped by
  source and model before the sort and the cap (`ModelTotal`), and the digest's model sentence reads it
  (`DigestInput.models.byModel`); test/digest.test.ts holds a model with a main-session and a subagent row, and a cap of
  one row under a sort by name.
* Review round 3 (F2, R6-3): `heatmap()` takes its day values from the day and hour buckets (`heatmapValues`, one
  pass over `bucketsIn` from the first of the grid's first month) instead of `Aggregator.series`, which puts a month
  bucket on the month's first day; a day of a month that holds a month bucket and has no usage of its own is outside
  coverage. test/stats.test.ts holds a whole rolled-up month and one with its last day kept; docs/counting.md says so.
* Review round 3 (F2, R6-4): `heatmapValues` also says which days hold billable tokens without a price; `heatmap()`
  counts active days and the streak by usage in both metrics, prints `{day}: –` for a used day without a priced cost
  and appends ` ⚠` to a partly priced day's cost (the peak's too). `PeriodRow.costPartial` (`factsFor`'s new
  `unpriced`, the totals rows' rule; false while costs are off) is read by the page's and the markdown's calendar rows
  and the month projection. test/stats.test.ts, test/dashboard.test.ts and test/textViews.test.ts hold them;
  docs/dashboard.md says so.
* Review round 3 (F2, R6-5): `quotaCard`'s accessible text takes `percentText(w.percent, 'used', overflowDisplay)`
  whatever `percentMode` says (the card's `percentText` still follows it); test/viewModel.test.ts holds both modes and
  the clamp; docs/status-bar.md says so.
* Review round 3 (F2, R6-11): `DigestInput.overflowDisplay` (optional; the view model passes `cfg.overflowDisplay`), and
  `criticalWindow` clamps before it rounds, as `percentText` does; test/digest.test.ts holds both modes and the view
  model's card beside the sentence.
* Review round 3 (F2, R6-8): `ViewModel.lowerBound` and `LocalBlockRow.cost`, `requests` and `complete` are gone, with
  the walk over every bucket the local estimate's cost took on each card without a quota (`costOfHourSpan`): no view,
  export or harness probe read them — the page, the markdown document, the Quick Pick and *Copy Usage Summary* print
  `localBlock.text`, the export's `lowerBound` is its own (exporter.ts), and the harness reads `lowerBound` on agent
  rows only. test/records.test.ts, test/stats.test.ts and test/invariants.test.ts (pinned and changed) hold the shapes
  and the one walk left.
* Review round 3 (F2, R6-9): a totals table takes its provider's buckets once (`spannedBucketsOf`: the filters, each
  bucket's local days, its cost worked out on first use) and each row sums and prices them in one pass by
  `Aggregator.sum`'s and `Aggregator.cost`'s rules, instead of two walks of the whole map per row; the KPI sparklines'
  four series of every shown provider come from one walk (`seriesMany`, each provider summed in the map's order and the
  providers added in theirs, as before) instead of twelve. On the reviewer's synthetic store of 71,500 buckets (400
  days × 20 models × 5 of 100 projects a day, 45 days of hours, Europe/Berlin), three alternating runs of 15 builds:
  `buildViewModel` median 488–570 ms → 400–419 ms, the three totals tables 116–142 ms → 78–83 ms, the KPIs 77–84 ms →
  53–70 ms; the whole view model's JSON is byte-identical before and after on that store rolled up at 120 days (30 days
  and all time, All and Codex) and on the test fixture with and without costs. test/stats.test.ts compares every day
  row and sparkline with the aggregator's own sums on a world with a month, hours, an unpriced and a fast bucket.
* Review round 3 (F2, R6-10): the export works out each bucket's day once (`rowsOf` returns the bucket with its day,
  compared by code units) instead of twice per comparison of its sort and once more per row; on 71,500 buckets
  (Europe/Berlin), three alternating runs: `toCsv` median 312–355 ms → 258–285 ms, `toJson` 351–375 ms → 271–301 ms,
  the files byte-identical. test/exporter.test.ts holds the order around a local midnight and a month.
* Review round 3 (F2, R3-3): the section's `<summary>` is named by its heading (`aria-labelledby="sh-<key>"`, the
  `<h2>`'s id), and the twisty's generated content carries an empty alternative (`content: "▾" / ""`,
  `var(--tp-closed) / ""`); test/dashboard.test.ts holds both (four pins changed with the markup); docs/dashboard.md
  says so. The harness's pictures of the page are pixel-identical before and after the accessibility items.
* Review round 3 (F2, R3-4): a chart column carries `aria-label` with its title's words, and its value label
  `aria-hidden="true"`; test/dashboard.test.ts holds both (one pin changed); docs/dashboard.md says so.
* Review round 3 (F2, R3-5): the quota card's problem box, its local-estimate box and the quota invitation carry no
  `role="status"`; test/dashboard.test.ts holds the section without a live region (five pins changed, two of them
  absence checks that now look for `class="box">` and `role="status"` apart); docs/dashboard.md says so.
* Review round 3 (F2, R3-6): the sort arrows' generated content carries an empty alternative (`content: " ▲" / ""`);
  test/dashboard.test.ts holds both; docs/dashboard.md says so.
* Review round 3 (F2, R10-3): `sAgents` takes the selected key from the shown details (`a.selected.key`) before the
  stored `ui.agentSelected`, so a launch key (`l:…`) resolved to its record (`a:…`) marks the record's row;
  test/dashboard.test.ts pins the resolved launch's `aria-selected` and the single `tabindex="0"`.
* Review round 3 (F3, R2-1): a quota window goes to the page without the figures the clock moves at every build and the
  page never reads — the verdict's gap and ratio, the forecast's rates, end time, confidence and basis — and with its
  elapsed share and the forecast's end to one decimal (`pageQuotas`, docs/development.md); the host's view model keeps
  them. The quota section, its sparklines with it, was pushed whole every five seconds while the dashboard was open:
  on a synthetic world with 90 days of quota history 70 KB/s, now 45 KB/s.
* Review round 3 (F3, R2-2): the reset history's rows go to the page without the retrospective's cycle list, which the
  page never reads (`pageRetro`); the host keeps it, and the text views read `enough` from it as before. After 90 days of
  quota history a whole-page push is 451 KB instead of 623 KB, and the history section's fragment 1.4 KB instead of
  172 KB.
* Review round 3 (F3, R2-3): the status bar assigns an item's property only when it changed since the item's last frame,
  and shows an item once, when it is made — VS Code sends the whole entry to the window at every assignment, and every
  property of every item was assigned every second (12 a second, 4 KB of tooltip markdown, in an idle window). One
  frame builds each provider's usage table and the price line once instead of once per item (15 sums over the buckets
  instead of 55 with nine entries; a median 3.2 ms instead of 10 ms).
* Review round 3 (F3, R2-4): a window that starts as a follower reads and restores the token snapshot and the reset
  history once, and builds the view model once — it read both files twice and built the model three times (on a 5.4 MB
  snapshot: 10.9 MB read and 645–685 ms to activation before, 5.4 MB and 298–319 ms after). A follower's reload reads
  the reset history again only when its file changed.
* Review round 3 (F3, R2-5): a kept quota reading costs the leading window a median 2–3 ms to add and 9–26 ms to save
  on a 90-day history of 13,325 samples, where it cost 10–14 and 65–75 ms: the add finds the previous reading of its
  stream at once and thins only its own streams, and the save reads the file back only when another window changed
  it.
* Review round 3 (F3, R2-6): the bridge's installed and shadowed state is read from Claude Code's settings files only
  when one of them, the script or the node changed — every view-model build read and parsed all three (36 reads a
  minute while a session writes).
* Review round 3 (F3, R2-10): the timed save of the token snapshot looks at every one-second tick of the status bar;
  its own five-second timer woke every window twelve times a minute (90 timer wakeups a minute in a leading window,
  now 78). The save cadence is unchanged.
* Review round 3 (F3, R2-9): the dashboard page's script is inlined without its comments and indentation
  (esbuild's `minifyWhitespace`, every name kept): 29.6 KB less in every dashboard document and in the extension's
  bundle.
* Review round 3 (F6, R1-7): docs/counting.md's *What a re-read keeps* names the interim after a raised
  `tokenPace.hourRetentionDays`: the days the snapshot had formed come back from the re-read as hours, shown under the
  zone of now, until the roll-up folds them into the day they were formed in.
* Review round 3 (F6, R6-7): docs/export.md says what the `input` column, the `TOTAL` row and `totals.input` add up per
  program and that `totals.usage` is the total to compare; its 2.0 sentence on `pricing.checked_later` names the Gemini
  rows as the table holds them (eleven and, since 2.1.3, four more).
* Review round 3 (F6, R8-3): docs/dashboard.md's Records paragraph says the section ranks what the snapshot keeps after a
  re-read — since 2.1.2 the older days among them —, not fewer records.
* Review round 3 (F6, R10-4): docs/agents.md names Gemini CLI beside Codex where the switch leaves the section out, and
  says the tree reads Claude Code's agent transcripts only: Codex's subagent threads and Gemini CLI's subagent
  recordings are counted in the totals, not drawn.
* Review round 3 (F6, R4-10): docs/privacy.md lists the debug log file among the writes, the `codex` lookup's directory
  listings among the reads and the credentials parser's top-level and bare-token fallback, and says the quota fetch,
  not Token Pace as a whole, has no endpoint setting.
* Review round 3 (F6, R8b-10): docs/quota-cache-format.md says Token Pace takes the provider from the setting that names
  the file and does not check `source`.
* Review round 3 (F6, R8b-1, the docs only): docs/troubleshooting.md and docs/status-bar-states.md no longer say that
  *Re-read history* picks up a quota cache file that appeared — it never reads one; the file is read again within about
  five seconds by itself. The card's click for these two states is unchanged in 2.1.3.
* Review round 3 (F6, R8-4): the README's status-bar alt text says the picture shows Preview Status Bar States.
* Review round 3 (F6, R8b-11): media/screenshot-prompt-cache.png is cropped losslessly from 840 × 912 to 840 × 871,
  below the second session's heading — its last line was cut by the picture's edge.
* Review round 3 (F6, R8b-2, R8b-9): docs/release.md's recovery step no longer asks for the token's expiry in this
  repository, and its gate sentence names release.yml's `env.HAS_<TOKEN> == 'true'`.
* Review round 3 (F6, R8b-8): docs/languages.md records 2.1.1 and 2.1.3 (no text changed) and 2.1.2's two sentences in
  the twenty-seven languages (the ledger's n=5 and n=6, 54 values).
* Review round 3 (F6, the sweep of the pages against this entry): docs/numbers.md says Codex's fresh input leaves its
  cache writes out as well; docs/dashboard.md's cache economy no longer says Codex bills no cache write before it says
  that Codex bills them; docs/privacy.md names the `.claude.json` inside Claude Code's directory and the read of
  `claudeCode.environmentVariables`; the README's privacy part names the debug log file.
* Review round 3 (FP2, verify V-7): the pinned seeds of test/carryScenario.part2.test.ts say which generator made the
  history they were pinned with — those found by a 2.1.3 batch run with the steps 2.1.3 added, as the batch did. Seed
  9458 at 80 steps was pinned without them, a history that never failed: with B-2's helper reverted the pin passed. It
  runs with them now and fails with that helper; seed 7000053 at 120 steps (V-1) is pinned the same way and fails with
  V-1's change reverted.
* Review round 3 (FP2, verify V-6): a window arms no ingest while it activates — the cold scan reads every file right
  after. The ingest its debounce started went over every known file again when the cold scan ended within 400 ms (a
  small history) — nothing was counted twice, but it read beside an agent poll's pass, and the wiring test that waits
  for the poll's exact total failed now and then under load. A takeover of the lease still reads what arrived while
  another window led.

## 2.1.2 — 2026-12-04 (first published with 2.1.3)

### Fixed

* **Switching `tokenPace.attribution` on, or `tokenPace.showProjectNames` to `basename`, no longer loses the usage of
  transcripts that are already deleted.** Both switches read every transcript again, and Claude Code and Gemini CLI
  delete theirs after about 30 days, so everything older (the heat map, the months, the records) was gone after the
  switch. The figures the snapshot held beyond what the transcripts still give are now kept, under *no project*; the
  same holds when the switch was made while VS Code was closed, and when VS Code is closed while the transcripts are
  being read again.
* **A new Codex rollout or Gemini CLI recording is no longer read from the middle when it reuses a deleted one's file
  number.** 2.1.1 recognised an archived rollout by its file system number (inode) alone; a new rollout or recording
  that got the number of a deleted one took over its read position and its first turns went uncounted. A moved rollout
  must now also be the same rollout — the same file name, or the same first record; a Gemini CLI recording, which is
  never moved, only under its own name.
* **A Claude Code session resumed into a new file no longer counts its earlier replies a second time.**
  `claude --resume --fork-session` copies the conversation into a new transcript; when more than 4,000 other replies
  had come in between, Token Pace counted every copied reply again, in its original hour. Replies counted in the last
  45 days are now recognised wherever they appear again.
* **A reply Claude Code is still writing while Token Pace reads many transcripts at once (the first start, a switch, a
  re-read, a start after days away) is no longer counted twice.** With more than 4,000 replies read after its file,
  Token Pace let go of the unfinished reply and counted its next lines as a new one; finished replies now go first.
* **Clear Stored Data in a second VS Code window no longer deletes data that comes straight back.** The window that
  reads the transcripts keeps the token snapshot, the quota cache and the quota history in memory and wrote them again
  within minutes. A window that only displays now takes over the reading first; while another window reads, those three
  stay and a message says to run the command in that window.
* **On Windows, a status line chained behind the Claude Code status-line bridge runs as written again.** Token Pace
  passed the previous command with a caret before every `&`, `|`, `<`, `>` and `^`, which reached it unchanged, so a
  pipe or a `&&` chain broke, and a chained command with a double quote in it (a quoted `C:\Program Files\…` path)
  reached `cmd.exe` altered. A status line already connected keeps its command; the updated bridge script reads it
  and runs it as written from the next VS Code start. Connecting again writes the new form, in which no shell can
  change the chained command, and a `$` or a backtick in a storage path is no longer expanded on macOS and Linux.
* **Fetch Quota Now says why a provider is not fetched** when its list of quota sources (`tokenPace.claudeQuotaSources`,
  `tokenPace.codexQuotaSources`) leaves out `poll` — since 2.1.1 nothing is fetched for it, and only the log said so.
* **Clear Stored Data names an item it could not delete by the name the list showed** (*Prompts (prompts.json)*), not
  by an internal key (*prompts*).

### Changed

* **The token snapshot no longer grows with transcripts that are gone.** Token Pace kept a read position for every
  transcript it ever opened, a Gemini CLI recording's with up to 20,000 counted ids, long after Claude Code and Gemini
  CLI had deleted the file — about 11 MB after a year of 64 transcripts a day. A read position whose file has been gone
  for 45 days is now replaced by a 6-byte fingerprint, kept 13 months, so a file restored from a backup in that time is
  still not counted twice; the same year now ends at about 2.5 MB. A file that cannot be opened no longer gets a read
  position at all.
* **Re-read Token History keeps your older history.** It read only the transcripts still on disk, so all usage of
  transcripts Claude Code and Gemini CLI had deleted after 30 days was gone after it — and the troubleshooting page
  recommends the command. Now, per provider, the stored figures before the first day the transcripts cover stay as
  they were, and from that day on the transcripts alone count, so a wrong figure there is still corrected. *Clear
  Stored Data…* remains the fresh start.

### Internal

* Audit round 2 (C1, A3-2): the re-read after an attribution or names switch carries the stored history over
  (`Aggregator.carryHistory`, per hour, day or month cell the larger of the stored and the re-read figure); until the
  re-read has read every file, every save writes the stored snapshot.
* Audit round 2 (C1, L-1): `MovedCursors` in src/scan.ts takes a cursor over only for the same rollout
  (`sameRollout`: the file name, else the first record's time against the cursor's `startTs`).
* Audit round 2 (C1, A1-3): a full sweep marks a read position gone (`Cursor.goneSince`, only under a directory walked
  without a fault — `walkTranscripts` in src/discover.ts); the roll-up drops it after `GONE_PRUNE_DAYS` (45) for a
  fingerprint in `Snapshot.goneFiles` (`GONE_KEEP_MONTHS`, 13); the A3-2 re-read carries both over.
* Audit round 2 (C3, R-1): `carryHistory` hands every stored read position the re-read has none for over as it was
  (C1 fingerprinted it, so a transcript the re-read could not open or whose directory it could not walk lost every line
  added to it later); under `max` it keeps the stored `claudeSeen` beside the re-read's, and under `before` a provider
  with a stored file the re-read did not read although it exists (the host's `fs.existsSync`) keeps the `max` rule.
* Audit round 2 (C3, R-2): `Snapshot.dayLabels` (additive, at most `DAY_LABELS_CAP` 64 segments) records under which
  zone (resolved by name, `zoneName` in src/time.ts) and day boundary the roll-up folded which hours; `carryHistory`
  compares a re-read hour with a stored day or month through it (and the `before` rule's first day and session cut),
  the stored day horizon is the last roll-up's, and a late line for a folded hour goes to the day that roll-up gave it
  (`labelledDayOf`). Before, a zone or day-boundary change followed by a switch counted usage near midnight twice
  (+6.7 % of the moved history in the reviewer's run). Tool rows keep their ingest dates (the machine's zone): an OS
  zone change can still double tool calls near midnight in the 90-day tool table, as docs/counting.md says.
* Audit round 2 (C3, R-3): tests for the carry branches no test held — the timed save while a takeover's re-read waits
  writes the stored snapshot, a window that loses the lease mid-re-read drops its carry, the worker-failure fallback
  carries at once, and the `before` rule's cut of the tool rows.
* Audit round 2 (C3, L-3): `shellFor` in src/statuslineBridge.ts returns Node's `shell: true` form on win32
  (`/d /s /c "<command>"`, `verbatim`), and the bridge spawns with `windowsVerbatimArguments` (`spawnOptionsFor`).
* Audit round 2 (C3, L-4): *Clear Stored Data…*'s "could not delete" message lists `labelOf` of the failed keys.
* Audit round 2 (C1, A1-4): `Snapshot.claudeSeen`, the counted Claude message ids as 48-bit hashes per UTC day
  (`CLAUDE_SEEN_DAYS` 45, `CLAUDE_SEEN_CAP` 200,000), asked when `pending` misses; the agent replay never asks it.
* Audit round 2 (C2, A3-4 (b), A2-2): `LEADER_WRITES_BACK` in src/storage.ts (state, quota, history) — a follower's
  *Clear Stored Data…* takes the lease (`lease.tryAcquire()`) before it deletes them; `QuotaManager.unlistedPollers()` and
  `quotaSourcesSettingOf()` for *Fetch Quota Now*'s message. Two new strings, the 2.1 ledger's n=5 and n=6 (German
  written, the 27 other languages' lists pending until the join).
* Audit round 2 (C2, A2-5): `bridgeCommand` writes `-- --b64 <base64>` (`PREVIOUS_B64`) and quotes the paths with
  `shellQuote` (no caret on win32); `parseBridgeCommand` and `migratedCommand` read both quotings;
  `previousCommandOf` in src/statuslineBridge.ts decodes the new form and reads the old one (on win32 the caret
  escape removed).
* Audit round 2 (C2, A6-13): the registry's read side moved to `src/adapters/read.ts`; `src/adapters/index.ts` adds
  the usage page, the quota readers and the fetch to the same objects. The scan worker imports the read side alone:
  `dist/scanWorker.js` 267,374 → 223,465 bytes, without the poller, the credentials, the app-server, the quota readers
  and their URLs (its start, about 54 ms over empty folders, did not measurably change). `check-privacy` holds the
  worker bundle to it.
* Audit round 2 (C2, A5-6): the dashboard runs its fits once per render — a `toggle` event for a section the render
  created open runs none (`noteFittedOpen`, `toggleChangedFit` in src/webview/main.ts); 17 runs per whole render → 1 on
  the harness's default page in headless Chrome. Opening or closing a section still runs them at once.
* Audit round 2 (C2, A6-3): the four tests that hold a manifest's quoted date example to `Intl` (T15 for vi and fa, the
  six languages' reset part, the weekday forms of the languages page) compare under CLDR 48 or later only and are
  skipped with the reason elsewhere (`test/helpers/cldr.ts`); the suite is green under Node 22.22.0 (ICU 77.1) as under
  22.23.3 (ICU 78.3).
* Audit round 2 (C2, A6-15): `@vscode/vsce` 4.0.0 (Node 22 or later) with the lock update; `npm audit` finds 0
  vulnerabilities (6 high before, all in vsce's dev tree); `vsce ls` lists the same 101 files; `markdown-it`, which
  vsce 3 brought along and the bidi test renders with, is a development dependency of its own.
* Audit round 2 (C2, A4-13): docs/cost.md and the header of src/prices.ts no longer say that a figure priced from the
  nearest rule is marked on the page — the exports mark it (`priceApproximate`), the dashboard names the days the prices
  were read.
* Audit round 2 (C2, L-2): `Aggregator.carryHistory(old, now, rule)` with `CarryRule` `before` — per provider the
  re-read's first local day (`firstDays`); stored cells from that day on dropped, earlier ones through C1's rule (a
  straddling month keeps the larger), tool rows and gone sessions' records before it, the counted Claude ids of the
  days before the re-read's first; `rescan()` holds the in-memory table (or a switch's waiting carry) as `carry` with
  `carryRule` `before`, `rescan({ fresh: true })` after *Clear Stored Data…*.
* Audit round 2 (C4, V-1): `carryHistory` compares an hour with the stored days up to the furthest the roll-ups folded
  (`foldedHourBoundary`: the last `dayLabels` segment's `before` when later than the horizon of the stored setting), and
  a day or a month either side holds as a bucket of a provider whole (a 2.1.1 snapshot has no `dayLabels`). Before, a
  raised `tokenPace.hourRetentionDays` or `tokenPace.retentionDays` followed by a switch counted the history between
  the new and the old horizon twice (the verifier's 6000 → 7500).
* Audit round 2 (C4, V-2): `carryHistory` hands no stored read position over whose inode a re-read position of the same
  provider (one without the agent tables, as `MovedCursors`) holds under another path. Before (since C3), a Codex
  rollout archived between the stored save and the re-read, and unarchived later, was read again from the stored offset.
* Audit round 2 (C4, V-3): `carryHistory` takes the stored open messages (`pending`) the re-read neither holds nor
  counted (not in its `claudeSeen`), then `trimPending()`, and the newer `codexLast`. Before, the later lines of a reply
  streaming at the save, in a file the re-read could not read, were passed over as a copy (output, final mark and tool
  calls lost). A reply the re-read counted and let go is not taken: its stored figures are older.
* Audit round 2 (C4, F-1, found by the generated histories of L-5): `sameRollout` in src/scan.ts takes a cursor without
  `startTs` over under its own file name only (2.1.1 and C1 took it over under any name): a Gemini CLI read position has
  no `startTs`, and a new recording on a deleted one's inode lost its first responses.
* Audit round 2 (C4, F-2, found by the generated histories): the host's check for the `before` rule's fallback is
  `transcriptMayBeThere` in src/discover.ts (a stat that succeeds or is refused, or a configured directory that is away)
  instead of `fs.existsSync`, which said no for a file in a directory without the right to walk it: the provider lost
  its stored usage from the re-read's first day on, and the read position resumed after it once the directory was
  readable (C3's test lifted the fault before the carry, the host carries at once).
* Audit round 2 (C4, F-3, found by the generated histories): `trimPending` moves an open message of the last
  `PENDING_OPEN_DAYS` (7) without its final line behind the finished ones before it drops the oldest read (a scan reads
  in the walk's order), at most `PENDING_KEPT_OPEN` (256) per trim; since C1 the later lines of such a reply were passed
  over as a copy, before C1 counted as a new reply. 100,000 replies read into an empty table, a third never finished
  (1,000 of them in the last week): 1.24–1.37 s before, 1.22–1.35 s after (three rounds, twice, the same script).
* Audit round 2 (C4, F-4, found by the generated histories): under `before`, a stored read position of a provider whose
  files move (no agent tables) that the re-read did not meet and no sweep marked gone (`goneSince`) keeps the provider on
  `max` too — a Codex rollout archived after the last read whose new path could not be read lost its usage from the
  first day on, and was then taken over and read on after it. `readElsewhere` (V-2's inode check) is shared by both loops.
* Audit round 2 (C4, F-5, found by the generated histories): `carryHistory` hands the stored `dayLabels` to the result
  (which has none), and the roll-up folds an hour a segment covers into `labelledDayOf` (the day that segment's
  configuration gives); before, the first roll-up after a carry labelled every older hour with the configuration of
  now, and after a zone or day-boundary change a reply near midnight that a later re-read met again (its file unreadable
  at the first) was counted twice. `labelledDayOf` asks the last segment first.
* Audit round 2 (C4, L-5): test/carryScenario.test.ts — seeded generated histories (mulberry32; 100 seeds of 40 steps in
  the suite, about 35 s; `TP_CARRY_SEEDS=<first>:<count>` and `TP_CARRY_STEPS` run others) over the three providers
  against the real Aggregator and scan in a temporary directory: appends (a Claude reply streamed over lines), deletes,
  a Codex archive and unarchive, a Gemini CLI recording on a reused inode, unreadable files and directories, saves and
  restores (also a 2.1.1 window's), roll-ups with the retention settings raised and lowered, zone and day-boundary
  changes, late lines, forks, a 4100-reply burst and switches (`max`) and *Re-read Token History* (`before`), also twice
  and over a 2.1.1 snapshot. Invariants per provider after every step: never above the truth; after every full scan
  exactly the truth less what no scan could read and what a carry may lose by the documented limits; `max` keeps the
  stored figures; a second carry changes nothing; a roll-up, a save and a restore change nothing. It found F-1 to F-5;
  seeds 1–300 and 1001–1150, 5001–5150, 9001–9150, 20001–20150, 30001–30150, 40001–40150, 60001–60150, 70001–70150,
  80001–80150, 100001–100150, 110001–110150, 120001–120150, 200001–200150, 210001–210150 (40 steps) and 50001–50060,
  90001–90060, 130001–130060, 220001–220060 (80 steps) pass. docs/counting.md says the cell limit of the max rule.
* Audit round 2 (C4, V-4): `DAY_LABELS_CAP` 64 → 512 (about 28 KB at the cap); beyond it the oldest segments go and their
  days are compared under the oldest one kept, as docs/counting.md says. Before, 80 zone changes (a traveller) were
  enough for a switch to count usage near midnight twice (+280 of 14,400 in the verifier's run).
* Audit round 2 (C4, V-5): `CarryResult.keptByMax` (provider ids and file counts) and `carryLogLine` in src/agg.ts — the
  Re-read log line names the providers a file that is there but was not read kept on the larger of the two.
* Audit round 2 (C4, V-6): tests for C3 branches that survived their mutation — `processIo.spawn` (now exported) hands
  `verbatim` to `child_process.spawn`, the `before` rule's first day and session cut under the stored labels, the cap.
  The `dayOfH` branch for the re-read's own labels stays, with a comment: the host never rolls a re-read up before its
  carry, a test does.
* Audit round 2 (C4, V-7): `shellFor` gives the cmd form (`/d /s /c "<command>"`, verbatim) only to a `ComSpec` named
  `cmd` or `cmd.exe` (Node's own test); another shell gets `-c <command>` without verbatim, as Node's `shell: true`.
* Audit round 2 (C5, B-1, found by the generated histories at 120 steps): the first roll-up without a `dayLabels`
  record (a 2.1.1 snapshot, or one a 2.1.1 window saved) starts it at the end of the newest day or month the table holds
  (`formedDaysEnd`, over all providers) when that is later than its horizon. Before, with `tokenPace.hourRetentionDays`
  raised it started at the new horizon, before the days 2.1.1 had folded; after a later zone change a switch compared
  their hours under the new zone and counted usage near midnight twice (8,800 → 12,800 in the verifier's case).
* Audit round 2 (C5, B-2, found by the generated histories at 120 steps): where both sides of a carry hold a Claude
  reply open, the re-read's open message takes, counter by counter, the stored figure where it is larger — as far as the
  carry added the stored excess of that cell to the buckets (none under `before` from the first day on, none where the
  re-read's figure of the cell was larger) —, final when the carry added the stored final reply; tool calls the larger
  per name. Before, the re-read had read a fork's copy of the reply's first lines, the buckets kept the stored larger
  figures, and the original's next line added its growth from the copy's: output 442 → 692 for a truth of 478.
* Audit round 2 (C5, T-1): test/carryScenario.test.ts checks where the usage lies, not only how much — after a carry the
  months before the re-read's first month hold what the stored table held (both rules, also after deletions), after a
  full scan each month the truth of its replies, with attribution on each project the truth of its transcripts and none
  under no project, and no session record more than its transcript gave (each with its exclusion and the docs sentence);
  the suite adds six fresh histories of 120 steps and the two pinned ones (about 49 s for the file).
* Audit round 2 (C5, T-2, T-3): the open messages are a `PendingTable` in src/agg.ts — the replies still being written of
  the last seven days in an insertion-ordered map of their own, the rest in another; a trim drops the oldest of the
  rest, then (nothing else left) the oldest unfinished, in O(1) — a head of the first that has finished or aged out
  joins the rest first (F-6, below); both together hold at most 4000 (`PENDING_CAP`). The snapshot keeps its one `pending` list (the rest first),
  and a restore sorts it again by `final` and the hour; the agent replay's table is one too. Before (C4, F-3), a trim
  passed over at most 256 unfinished replies, so the 257th (513th, …) of the last week was let go ahead of finished ones,
  and reading took 2.7 times as long once they filled the table. Measured with the verifier's script (two rounds,
  dd01a90 / 9088a65 / now, ms): 100,000 replies a third unfinished 1683–1606 / 4632–5094 / 1566–1646; all unfinished
  1731–1642 / 5052–5686 / 1522–1652; the clock a year behind 1523–1599 / 4979–5138 / 1520–1624; a year ahead
  1544–1664 / 1672–1721 / 1606–1524; 300,000 all unfinished 4717–5067 / 16230–15788 / 5039–4791.
* Audit round 2 (C5, T-4): C4's F-4 clause (a stored read position no sweep marked gone keeps *Re-read Token History* on
  the larger of the two) applies only to a provider whose files move — the registry's new `filesMove`, Codex's alone;
  Claude Code and Gemini CLI are judged by `transcriptMayBeThere` alone, as before F-4. Before, one Gemini CLI directory
  that could not be walked left every deleted recording unmarked and kept Gemini CLI on the larger of the two at every
  re-read (an older build's double count never replaced: 1,800 for 800). `CarryResult.keptByMax` counts such files as
  `moved`, and the log line says they "may have moved" instead of "are there but were not read".
* Audit round 2 (C5, T-5): a rollup test holds V-1's hour part (`foldedHourBoundary`), which no test caught when reverted
  to the horizon of the setting: replies at 20:30 UTC rolled up under Tokyo with 45 days, then under UTC with 90, then a
  switch — 55,000, not 74,900.
* Audit round 2 (C5, T-6): an extension test holds the host's check at *Re-read Token History* (`transcriptMayBeThere`,
  C4's F-2): a stored file in a directory without the right to search it keeps its usage and the log names Claude Code;
  the host handing `fs.existsSync` instead passed every extension test before.
* Audit round 2 (C5, T-7): `carryHistory`'s `readElsewhere` (V-2) takes a stored read position for a file the re-read
  read under another path only when the stored path is gone (`transcriptMayBeThere` says no: no such file under a
  configured directory that is there), as `MovedCursors.adopt` asks. Before, it matched the inode alone: a second Codex
  directory on another file system, away during the re-read, lost its read position when a local rollout had the same
  inode number, and was read again from its first byte once back. The device number is not asked (a boot that
  enumerates the disk anew changes it, src/tail.ts).
* Audit round 2 (C5, F-6, found by the generated histories after T-2, seed 1001895): T-2's first `PendingTable.trim`
  dropped an unfinished reply that had aged out of the seven days at once, ahead of the finished replies read before it;
  C4's form let it go in its turn. A reply whose last line came nine days after its first, behind a burst of 4,100
  replies, was let go by the first few new ones and its growth passed over as a copy. It now joins the others as their
  newest and goes in its turn.
* Audit round 2 (C5, L-6, seed 2000644 of the dry run): a limit the generated histories met and docs/counting.md now
  states — a reply copied into a fork while it was still being written, read again more than seven days later in a
  re-read that meets the copy, then 4,000 replies of other files, then the original, keeps the copy's figures (the
  original's later lines are passed over as a copy; 2.1.1 counted the copied part twice). Pre-existing since C1 (the
  same seed fails on 9088a65); the generator excludes a fork of a reply still being written in a history with the
  4100-reply burst, with that sentence, and a test pins the limit.

## 2.1.1 — 2026-12-04 (first published with 2.1.3)

### Fixed

* **An archived Codex thread is no longer counted twice.** Codex archives a thread by moving its rollout into
  `archived_sessions/` (and an unarchive moves it back); Token Pace read the moved file again from its first line, so
  its tokens and requests were counted a second time. It now recognises the moved file and reads on where it stood.
* **The day boundary follows the clock on the two days the clocks change.** With `tokenPace.dayBoundaryHour` above 0,
  one hour on each of those days was booked to the wrong day (in Berlin with a boundary of 4, 03:30 on the autumn day
  and 04:30 on the spring day).
* **A transcript that is a symbolic link is not read when it changes either.** The scan never followed a link, but a
  change event for one read the file it points to; both paths now leave it alone, as docs/privacy.md says.
* **A transcript with one line longer than 256 MiB no longer stops being read.** Every pass read the same 256 MiB
  again and never reached the lines after it; the over-long line is passed over and the file is read on.
* **A read that fails halfway through a file no longer counts its first lines twice.** The read position is kept
  after each line, so the next pass goes on after the last line counted.
* **Every window shows the quota the fetching window fetched.** A second window read `quota.json` only when it
  started, so after a few hours an older local reading (for example `~/.claude.json`, marked stale) won its card; it
  now reads the file again whenever it changes. A *Fetch Quota Now* in such a window no longer writes its own older
  reading of the other provider over the fetching window's.
* **"poll" left out of `tokenPace.claudeQuotaSources` or `tokenPace.codexQuotaSources` means no fetch for that
  provider.** Under `tokenPace.quotaSource: "poll"` Token Pace still fetched it on the interval (with Claude Code's
  token, or through a standing `codex app-server`) although the card never showed the answer. Now nothing is
  requested for it and the Output channel says why once.
* **A reset announced more than eight days ahead no longer starts a run of fetches.** Such a reset fired its re-poll
  at once, and with a reset time that moved slightly from one answer to the next that became one request after
  another; a reset written with sub-second jitter, or carried along by an idle rolling window, arms one timer or none.
* **A quota reading dated in the future no longer wins.** A cache file whose `fetched_at` lies more than five minutes
  ahead (written in milliseconds, or by a machine whose clock runs ahead) is listed but no longer shown in place of
  the current figures, no longer holds Token Pace's own fetch back, and is not kept in the history.
* **When the lease file cannot be written** (a full disk, read-only storage), a window still reads and fetches
  instead of every window waiting for a leader that does not exist.
* **A folder named `codex` on PATH is no longer taken for the Codex executable**, and a failed start of the
  app-server names its error code only, not the path.
* **A `Retry-After` from the endpoint holds the next fetch back six hours at most.** One answer of a year (a proxy,
  an error page) stopped every scheduled fetch until then, across restarts.
* **Copy Diagnostics masks the password in `http.proxy` too.** The report printed the setting as it stood, so a proxy
  URL with `user:password@` showed the password; a password holding an `@`, and a proxy variable written without
  `http://`, are masked whole now as well.
* **A workspace can no longer change the settings that rewrite the shared history.** `tokenPace.attribution`,
  `tokenPace.showProjectNames`, `tokenPace.hourRetentionDays`, `tokenPace.retentionDays` and
  `tokenPace.leaderElection` are machine-scoped, and in Restricted Mode no workspace value of them applies: a cloned
  repository's `.vscode/settings.json` could fold the hour buckets for good, delete the per-project split or make a
  second window write the snapshot. A value you set in a workspace's settings stops applying; set it in your user
  settings.
* **A window that follows another no longer reads every transcript itself.** *Re-read Token History*, *Clear Stored
  Data…*'s token snapshot and a switch of `tokenPace.attribution` or `tokenPace.showProjectNames` read the leading
  window's snapshot there instead — with several windows open, a settings change made each of them read everything.
* **A token snapshot that cannot be read is kept.** One cut short, or written by a later version, was replaced by a
  rebuild from the transcripts without a word — the history older than the transcripts with it. It is now kept as
  `state.json.unreadable-<time>` and the Output channel says so; *Clear Stored Data…* deletes it with the snapshot.
* **Uninstalling Token Pace from one editor leaves its storage in the others.** The uninstall step removed the stored
  data of VS Code, VS Code Insiders, VSCodium, Cursor and Windsurf alike; now only that of the editor it is removed
  from.
* **An agent whose lines are dated ahead of the clock no longer shows as running.** Lines written while the clock ran
  ahead (a machine that boots with its clock in local time, a resumed virtual machine) kept the agent *Running*, its
  session active and the agent poll busy for as long as the difference lasted; such a time now reads as silence.
* **A long workflow run keeps its early agents.** An agent whose last line was more than seven days old was dropped
  while its run was still listed, and the tree then called it an agent "without a counted reply" and left its tokens
  out of the run's usage; a run's agents now stay as long as the run does.
* **A token snapshot edited by hand, or written by another build, can no longer stop the extension or the
  dashboard.** A read position of `null` stopped Token Pace from starting under `tokenPace.attribution: "none"`; a
  session record without its models broke the dashboard, one with a time beyond the calendar the JSON export, and
  negative or fractional counters of an agent were added onto. Each such field is now checked when the snapshot is read.
* **"Not today" lasts until midnight on the days the clocks change.** On the autumn day the alerts spoke again at
  23:00, on the spring day only at 01:00 the next morning.
* **Typing a custom range is no longer undone while a session runs.** Every reply of a running Claude Code session
  redrew the dashboard's filter bar, and with it the two date fields under the keyboard; the bar now changes only when
  its chips do, and a date being typed stays when it does.
* **The dashboard keeps your place when its figures move.** A section redrawn by new data no longer drops the
  keyboard focus (a sortable column head, a day of the chart, the chart's metric, a chip) or jumps a table scrolled
  sideways — at sidebar width the Models table hides columns behind that scroll — back to its start.
* **An apostrophe in a translated word shows as an apostrophe.** Italian and Turkish readers saw `&#39;` in the
  Tokens table's note, the Prompts section's messages and a few other places.
* **A dashboard VS Code reloads on its own no longer stays on "Loading…".** After *Developer: Reload Webviews* or a
  restarted webview process the page now asks for the whole dashboard and gets it.
* **Showing the dashboard again no longer redraws it whole.** The view keeps its page while hidden; coming back
  brings only what changed, and the tables' sideways scroll and the open explanations stay.
* **The Prompts section no longer stops updating after a drag that ends outside the dashboard** (its scrollbar or a
  text selection carried over the editor); only a press inside the section holds its redraw back.
* **The details of an agent opened right after its launch stay open.** Once its transcript was read, the panel
  closed and said the node was no longer in the tree, of an agent running in it.
* **A fast-mode row of the Models table names the rates it was costed at.** A Claude Opus 5 (or 4.8, 5.5, GPT-6 Astra)
  row in fast mode showed the standard rates in its Price column while its cost was at the fast ones.
* **"Avg per active day" and "Active days" leave rolled-up months out.** A month folded into one bucket (rollouts older
  than `tokenPace.retentionDays`) counted as one active day carrying a month of usage, so a long range read an average
  several times too high; the month still counts in the range's usage, requests and cost.
* **A compact quota item says "reset due" once** — it read `CC reset due·reset due` (or the passed clock time) for a
  window whose reset had passed.
* **The Tokens table's "Current 5 h window" no longer sums a window that has ended.** Once its reset has passed
  without a newer reading, the row is the trailing span, as the card above says *reset due*.
* **Figures at a unit's border read as the next unit:** `1M` instead of `1,000K` (and `1G` for `1,000M`), `1h` / `1 h
  ago` instead of `60m` / `60 min ago`, `2d` instead of `48h`.
* **A price read ahead of its start names the day it was read.** From 2027 a Gemini Flash row's Price column would have
  said `list as of 2027-01-01`, the day Google announced the full rate for, not the day it was read.
* **A budget's projection is explained in your language.** The line under a budget's projection (*so far … · Avg
  …/day · … days left*) was English in every language; it is the calendar card's translated sentence now.
* **Copy Usage Summary names the provider in its cache-economy lines** (*Claude Code*, not `claude`) and keeps the ⚠
  of a saving that is a lower bound, as the markdown view does.
* **An exported CSV cell no longer runs as a spreadsheet formula.** A model id, a tool name or a folder's name that
  starts with `=`, `+`, `-` or `@` is written with a leading `'`, which spreadsheets read as text.
* **The CSV and the JSON export agree on whether a total is a lower bound** — an unpriced bucket holding only cache
  reads made the CSV's total one and the JSON's not.
* **A budget's label is shown as written in the status-bar tooltip**: markup in it (a tag, a link, bold) is no longer
  rendered.

### Internal

* `quota.json` is written to a temp file and renamed into place, like every other state file; a reading or a failure
  is taken from it only when it is newer than the one in memory, and a request whose consent was withdrawn while
  it waited is neither sent nor kept.
* The quota fetch follows no redirect; the app-server's stdout is searched only in what arrived since the last
  newline and capped at 8 MiB per line; the unused `shadowingSources()` is gone and docs/quota-sources.md says what
  a shadowed status line reports.
* Each window saves the token snapshot through a temp file of its own process (`state.json.tmp-<pid>`), so two
  writers can no longer interleave one file. In the manifest, `capabilities.untrustedWorkspaces` is `limited` with the
  five settings above as its `restrictedConfigurations`; its description is unchanged.
* Reading a very long transcript line takes time in proportion to its length again (each chunk is searched once;
  before, every chunk was copied and searched together with the whole unfinished line).
* The dashboard's filter bar is built from a field of its own, `modelChips` (the Models table's names, at most
  twelve), not from the whole table; the page says `ready` once its script has run and the host answers a ready it
  did not write the document for with the whole page; shown again, the retained view gets only the changed sections
  (66 KB → 0 bytes in the full test fixture with nothing changed).
* docs/export.md says what the `hour` column holds: the hour's start as hours since 1970-01-01 UTC.
* **Less work while Claude Code writes.** The leading window saves the token snapshot at most every 30 seconds while a
  session writes (it was every 5 s, every 10 s while agents ran; the first change after a quiet spell still at the
  next tick, the exit save as before), and a following window reads the snapshot again only when it changed; the
  quota history is not rewritten when nothing in it changed. `~/.claude.json` is parsed again only when it changed
  (a 20 MB file: 79 ms every 5 s in every window before), and a transcript's placement is worked out once per file,
  not per line (a cold scan with attribution on: about a third faster on synthetic data).
* **CI and release.** Gitleaks reads `.gitleaks.toml`: its catch-all rule `generic-api-key` is off under `test/` and
  `test-e2e/` — the leak tests carry made-up secrets on purpose — and only that rule, so a provider's own token shape
  is still reported there. Every workflow pins its actions by commit, takes the latest Node 22 and prints the Node,
  ICU and CLDR versions it ran on; a failing test becomes an annotation, which can be read without a token. The
  release job no longer leaves its write token in the checkout and runs a pinned `ovsx`.
* **Build and tests.** The build fails when an entry or the test files are missing (it used to skip and pass);
  `noFallthroughCasesInSwitch` and `noImplicitReturns` are on; six wall-clock budgets in tests are ten times wider on
  a hosted runner; `npm audit fix` cleared three advisories of the development tree (the six that remain need the
  next major of `@vscode/vsce`; nothing of that tree ships in the package).

## 2.1.0 — 2026-12-04 (first published with 2.1.3)

**Projects on Windows join up, and two messages say only what applies.** On Windows, a folder used with Gemini CLI
and with Claude Code or Codex is now one project, not two. *Clear Stored Data…* says which programs delete their own
files after 30 days by default — Claude Code and now Gemini CLI —, and under the Codex view the quota box offers only
what helps Codex. Beside them two smaller fixes, a test that keeps every section of the dashboard from drawing a word
it was not sent, and the four new sentences in every language. Every setting, snapshot, export column and keybinding
of 2.0 keeps working.

### Changed

* **Clear Stored Data names each program that deletes its own files.** The confirmation says first that *the token
  snapshot is rebuilt from the transcript files that are still on disk*, then one line for each program that deletes
  its files by its own default: *Claude Code deletes its transcripts after 30 days by default, so usage history older
  than that is lost for good.* and *Gemini CLI deletes its chat recordings after 30 days by default, so usage history
  older than that is lost for good.* Codex keeps its rollouts and has no line.
* **The quota box under the Codex view offers only the fetch.** While no card has a reading yet, the Codex view's box
  says *No quota reading yet. You can fetch it from the provider, which asks for network access first.* and has the
  *Fetch quota now* button alone — it no longer offers the Claude Code status line, which gives Codex no reading.
  Under the Claude Code view, and under *All* while Claude Code's card waits, both ways stand as before.

### Fixed

* **On Windows, a folder used with Gemini CLI and with Claude Code or Codex is one project.** Gemini CLI writes a
  folder's path in lower case there while Claude Code and Codex keep its case, so with `tokenPace.attribution` on
  such a folder counted as two projects. Token Pace now compares a folder's path without regard to case on Windows,
  as Windows does, and on its first start moves the figures already stored onto the joined project once — from the
  paths of its own read positions and, for Codex, each session's working directory, read once more from its rollout's
  first line and not kept —: no history is read again and nothing is lost. A project whose key cannot be joined that way
  — a Codex rollout gone, a directory setting changed since — keeps its old key. On Linux and macOS nothing changes.
* **Gemini CLI's history is read again in full after a change of its directory.** Back from a downgrade to 1.15.0, a
  Gemini CLI recording is now known by its own path wherever it lies, so when `tokenPace.geminiDir` or
  `GEMINI_CLI_HOME` changed in between its history is read again in full — until 2.1 the file resumed half-way,
  without its earlier responses.
* **The progress tooltip follows the scan that is reading.** When an attribution or names switch restarts the reading
  of the transcripts during the first start, the *Reading token history…* item counts the new reading's files (*6 of
  12 files*), and a late message of the stopped reading no longer shows; until 2.1 the item stood at the stopped
  reading's count.

### Languages

* **The four new sentences in all twenty-nine languages.** The twenty-seven languages beyond English and German carry
  the confirmation's first sentence, the lines for Claude Code and Gemini CLI and the Codex view's quota sentence,
  translated by an AI agent and read again by further AI agents, not by native speakers; *Claude Code* and *Gemini
  CLI* are written whole in every language.
* **Three corrections in Arabic and Hebrew.** Arabic joins *و* to *Codex* in the question of *Fetch Quota Now*;
  Hebrew counts a request as feminine (*אחת*) in the Requests explanation; Arabic and Hebrew put the count of two
  Data quality lines in brackets after the sentence's own colon instead of a second colon. The questions only a
  native speaker can answer stay open and are listed on the languages page.

### Internal

* **Versions unchanged**: `STATE_VERSION` 9, `AGENT_TABLES_REVISION` 10 and `EXPORT_SCHEMA_VERSION` 6. The token
  snapshot gains one optional field, `projectKeyCase` — the word `folded`, written on Windows alone —, so the move of
  the projects runs once; a 2.0.0 build ignores it, and the next 2.1 start moves what 2.0.0 filed under the old key
  meanwhile. On Windows the project pseudonyms of an export change their value once; the schema does not.
* **A test holds every dashboard section to the fields it is sent with.** It reads the page's source, follows each
  section's drawing through every helper it calls, and fails when the section's fields lack one it reads — the kind
  of fault 2.0 fixed three times, where a section drew an old word until the dashboard was next drawn whole —; the
  ways of reading it cannot follow are not allowed, and a replay of eight changes holds every section drawn piece by
  piece to the same section drawn whole.
* **The re-key ledger.** 2.1's holds 4 entries since the 2.0.0 release (`l10n/rekey.json`), which the twenty-seven
  languages beyond English and German worked through in one package, 108 values; a test holds *Claude Code* and
  *Gemini CLI* in every value of the two lines that name them.
* **The dashboard harness** draws the Codex view's quota box at the narrowest sidebar and right to left — 702 probe
  files; the smoke test in a real window keeps its ten checks.

## 2.0.0 — 2026-12-04 (first published with 2.1.3)

**Gemini CLI is the third provider.** If you run Google's Gemini CLI on this machine, Token Pace now counts its tokens
from the chat recordings Gemini CLI writes itself — per model, per hour and day, per session and project, with the
cache share and the API list price where Google publishes one —, with nothing to configure, no network and no sign-in.
The provider switch at the top of the dashboard gains *Gemini CLI*, the chart draws Gemini's models in a hue of their
own, and Gemini CLI's quota card says honestly that there is no quota to show: Gemini CLI keeps none on the machine,
and its plans count requests, not tokens. Beside it the 1.15 leftovers: the Data quality section keeps a source's age
with its unit in a narrow sidebar, the attribution setting says *per-session data*, and two rare start-up races are
closed. A major number for a third provider, not a break: every setting, snapshot, export column and keybinding of
1.15 keeps working.

### Added

* **Gemini CLI beside Claude Code and Codex.** Token Pace reads the recordings below `~/.gemini/tmp/` — a main
  session's in `<id>/chats/`, a subagent's in `<id>/chats/<parent>/` — and counts every model response once, however
  often Gemini CLI writes it again: when its tokens arrive, when a tool call is added, when the file is rewritten
  whole. Its figures are in the Tokens, Models, Tools, Records, Projects and Sessions tables, the key figures, the
  chart (with the `subagents` split), the heatmap and the hours, the bar's tokens and cost entries, the Quick Pick,
  the markdown document, *Copy Usage Summary* and the exports. The input includes the tool-use prompt and the cached
  part, which is counted as the cache read inside it — as Codex counts it —, the output includes the thinking, and
  one response is one request.
* **The provider switch has a third button**, `Claude Code · Codex · Gemini CLI · All`, and the chart a third hue:
  Gemini CLI's models are cyan — the theme's terminal cyan, or a mix of its chart blue and green —, told apart by
  rank as the other two providers' are.
* **Gemini CLI's quota card has no quota.** Its title, *Gemini CLI keeps no quota on this machine, and its plans
  count requests, not tokens — Token Pace shows no limit, no reset and no pace for it.*, the local estimate of the
  last five hours while anything was counted in them, and *Gemini CLI deletes chat recordings after 30 days by
  default; usage Token Pace had not read before then is not counted.* No bar, percentage, reset, pace verdict,
  forecast or sparkline, no status-bar entry, no alert and no notification.
* **Gemini's prices**, read from Google's Gemini Developer API pricing page on 1 October 2026: Gemini 2.5 Pro, 2.5
  Flash and 2.5 Flash-Lite, 3.1 Pro Preview, 3.5 Flash and 3.5 Flash-Lite, 3.1 Flash-Lite, 3 Flash Preview, and 3.8,
  3.7 and 3.6 Flash at their promotional rate through 31 December 2026 and the full rate from 1 January 2027. A
  response whose prompt is longer than 200,000 tokens is priced at its model's long-context rate where Google states
  one, and left out with its sentence where it does not — *N long-context tokens have no published long-context rate
  and are left out.* —; a model Google's page does not list, such as `gemini-3-pro-preview`, stays unpriced (`–`),
  never `$0.00`. Under a Google sign-in Gemini CLI's requests are not billed per token: the figure is the API list
  price of the same tokens, as Token Pace's cost has always been for a subscription.
* **Settings for Gemini CLI**: `tokenPace.geminiDir` for recordings outside `~/.gemini` (one `.gemini` directory or
  several; without it `GEMINI_CLI_HOME` is honoured, and Gemini CLI's macOS sandbox directory `~/.cache/.gemini` is
  added when it exists); `gemini` as a value of `tokenPace.summary.scope` and of a budget's `scope`; `gemini` in
  `tokenPace.planName` and `tokenPace.planPriceUsd` for a Google AI plan — display only, never a limit.
* **What Gemini CLI's reader set aside is said**: in the Data quality section, the Quick Pick and the markdown
  document a line for responses whose recorded total is below input + output (counted as recorded), for tool calls
  without a usable name or id (not counted) and for a recording at its 20,000 counted ids, each only while its count
  is above 0; *Copy Diagnostics* counts the transcripts per provider and has a *Gemini reader* row.
* **The digest's cache sentence names all three providers** — *Cache hit rate — Claude Code 96 % (excellent), Codex
  71 % (good), Gemini CLI 58 % (good).* —, where a third would have been dropped.

### Changed

* **The store name** is *Token Pace — Claude Code, Codex & Gemini CLI*, and the description says that Gemini CLI gets
  tokens and API cost.
* **The page's accent follows the provider the switch shows**: under *Codex* the heatmap, the hours, a reading's
  sparkline, the first parts of the cost composition and the edge of an info box are purple, under *Gemini CLI*
  cyan; under *All* and *Claude Code* they stay blue.
* **The provider switch may take two rows** at the narrowest sidebar, 260 px, in Spanish, Finnish, Hungarian,
  Indonesian, Japanese, Polish, Brazilian Portuguese, Romanian, Turkish and Vietnamese — it wraps between its buttons,
  never inside one, and is one row from 300 px on.
* **"Both providers" became "all providers"**: the key figures' split and the Today tile name every provider, and
  `tokenPace.summary.scope`'s `both` reads *All providers together* — the value keeps its name, so a stored `both`
  stays valid and sums all three.
* **The attribution setting says "per-session data"**: `project` reads *Per-project figures and per-session data*,
  and the Projects table's note *at least — session data older than 45 days are not kept* — "records" is the Records
  section's word.
* **The key figures' explanations name each provider's rule**: a request is *one per recorded response*, and the
  cache hit rate is *cache reads ÷ all input*, counted beside fresh input for Claude Code and inside the input for
  Codex and Gemini CLI.
* **The price footnote folds** more than three rows of one provider checked on one day into one item — *Prices as of
  2026-09-06; checked later: claude-opus-5-5 (2026-09-24), 11 Gemini models (2026-10-01).*
* **The Data quality section lists quota sources only for the providers that have one**, so no line says that no
  source answered for Gemini CLI.
* **The JSON export's `schema_version` is 6**: no field is added and no column moves, but `source` can be `gemini`
  and `tier` `long`, and `pricing.sources` names `ai.google.dev`. The CSV of a machine without Gemini CLI is the CSV
  1.15 wrote.
* **The twenty-seven languages beyond English and German carry every text 2.0 added or changed**, translated by an
  AI agent and read again by further AI agents, not by native speakers; *Gemini CLI* is written as it is in every
  language.

### Fixed

* **A quota source's age stays with its unit** in the Data quality section of a narrow sidebar — *poll 2 min* no
  longer breaks between the source, the figure and *min*.
* **A second reading at start-up replaces the first.** An attribution or names switch made while the first reading of
  the transcripts was still under way — Settings Sync at start-up, say — stops that reading and starts again under the
  newest settings: until 2.0 the earlier reading's answer could arrive last and win.
* **A window that only displays another window's figures shows them all**: with `tokenPace.attribution` on in its
  own settings and a snapshot written under `none` it shows every figure without a project split and logs nothing; it
  reads again only when it takes over.
* **A table with nothing counted is a table of dashes** and no longer carries the `≈` note of a rolled-up span.
* **A cost column's heading follows your rates at once.** After a change of `tokenPace.pricing.multiplier` or
  `tokenPace.customPrices` the tables of the Tokens, Models, Records and Projects sections and of a drilled day went on
  heading their cost column *API cost* where it was *API cost (your rates)*, or the other way round, until the
  dashboard was next drawn whole.
* **A pressed project chip takes the folded-projects line away at once.** Pressing a chip of the filter bar's Projects
  row left "… projects folded into other projects" under the Projects table, as if the chosen projects were short of
  some, until the dashboard was next drawn whole; releasing the chip left the line out the same way.

### Privacy

* **Of Gemini CLI only the chat recordings are opened**: `<id>/chats/*.jsonl` and `<id>/chats/<parent>/*.jsonl` below
  each Gemini CLI `tmp/` directory. Never `oauth_creds.json` or any other file of `~/.gemini`, never `logs.json` (your
  prompts), `shell_history`, `checkpoints/`, `memory/`, the writer's temporary files or a recording of the old format.
  Of a recording only a model response's time, model, six token figures and tool calls' names, its own and its tool
  calls' ids as hashes, and of the first line the session's id with attribution on — never a message, a thought, a
  tool's arguments or its result.
  With attribution on the project marker `.project_root` gives the project its key; its path is never stored.
* **No network, no new host.** Gemini CLI keeps no quota on disk and Token Pace fetches none: no Google host is ever
  contacted, there is no usage page for Gemini CLI, and the network allow-list is unchanged. `GEMINI_CLI_HOME` is
  read as `CLAUDE_CONFIG_DIR` and `CODEX_HOME` are.
* **Two new fields in the token snapshot, and nowhere else**: `sources`, the providers of the build that wrote it, and
  per Gemini recording `geminiSeen`, twelve hex digits of a hash for each counted id — never an id, at most 20,000 per
  file. Neither is in an export, the log or the diagnostics report.

### Internal

* **Snapshot and agent tables unchanged**: `STATE_VERSION` 9 and `AGENT_TABLES_REVISION` 10; `EXPORT_SCHEMA_VERSION`
  6. A new snapshot version would have read every transcript again under attribution and lost what the transcripts
  no longer hold; `sources` instead lets a provider the snapshot's build did not read be read again, so a downgrade
  to 1.15.0 and back loses nothing that is still on disk.
* **The provider registry asks capabilities, not names.** The cache rule — whether cache reads lie inside the input,
  whether a cache write or a server tool is billed — is the provider entry's, in one place, where four copies tested
  for Codex; whether a provider has a quota, a prompt cache or an agent tree is a field of its entry; and a test counts
  every comparison of a provider id outside the registry, file by file — seven, each with its reason.
* **The re-key ledger.** 2.0's holds 43 entries since the 1.15.0 release (`l10n/rekey.json`), which the twenty-seven
  languages beyond English and German worked through in one package, 1080 values; a test holds *Gemini CLI* and
  *Gemini* in every value of the 23 texts and settings sentences that name them.
* **The smoke test in a real window has a tenth check**: a synthetic Gemini CLI recording in its throwaway home
  reaches the tokens entry, and `GEMINI_CLI_HOME` is unset for it, so it never reads a real recording.
* **The dashboard harness** draws Gemini CLI's view, its card and its hue at the narrowest sidebar and right to left,
  the switch's third button on every page — 693 probe files.

## 1.15.0 — 2026-12-04 (first published with 2.1.3)

**The quota card says when Token Pace is not fetching.** With `tokenPace.quotaSource` at its default `auto`, Token
Pace shows what Claude Code, its status line, a cache file or Codex last wrote on this machine and fetches nothing
itself; now the card says so beside an old reading and names where the figure comes from, and *Fetch Quota Now* asks
whether to fetch from the provider from now on instead of doing nothing you could see. Beside it the 1.14 leftovers:
every clock that may lie on another day names it, a figure stays with its label and its word in a narrow sidebar, the
dashboard's data quality says how many projects folded, the Quick Pick's two special project rows read as themselves,
a names switch made while VS Code was closed is noticed, the attribution settings say what they do, and six languages
write the reset clock one way.

### Added

* **The quota card says that Token Pace made no fetch of its own.** Under `tokenPace.quotaSource` `auto` or `cache`,
  once a reading is older than `tokenPace.staleAfterMinutes` (20 minutes by default) and marked ⚠ stale, a line
  beside it says why and where the figure comes from — *Token Pace makes no fetch of its own while
  tokenPace.quotaSource is “auto”. Source of this figure: claude.json.* (or the status line, the cache file, a
  transcript) —, and the tooltip, the Quick Pick and the markdown document carry the same sentence. Under `poll`, for
  a fresh reading and for a reading Token Pace fetched itself earlier there is none.
* **Fetch Quota Now under `auto` asks.** The command, and the card's *Fetch quota now* button beside the line, ask
  every time whether to fetch from the provider from now on — *That uses your Claude Code access token.* —: *Show
  what is sent* opens the consent dialog, and only its *Allow* sets `tokenPace.quotaSource` to `poll` in your user
  settings and fetches; once network access is allowed the button reads *Switch to poll*; *Not now* changes nothing,
  and the local sources are read again. Under `cache` the command says how to fetch and asks nothing. The question
  comes only after the command.
* **The dashboard's Data quality section says how many projects folded** into *other projects* — *3 projects folded
  into other projects (at most 200 are kept)* —, as the Quick Pick and the markdown document did, under a project
  filter too.

### Changed

* **French, Brazilian Portuguese, Italian, Polish, Dutch and Vietnamese write the reset clock one way**: a label in
  the status bar, the Quick Pick and the notifications — `réinit. : lun. 06:00`, `renovação: 06:00`, `reset: 06:00`,
  `đặt lại: 06:00` —, brackets inside a sentence, where they wrote a word for *at* that reads with a clock hour only;
  their examples of `tokenPace.resetFormat` follow the bar.
* **The attribution settings say what they do**: `project` reads *Per-project figures and per-session records*,
  `session` *The same as “project” — kept so that a value written earlier stays valid*, and the dashboard's
  `sessions` section *needs tokenPace.attribution*. The two values have always stored and shown the same; a `session`
  in your settings stays valid, and nothing is migrated.
* **The Quick Pick's two special project rows** read *No project: 12.4K* and *Other projects: 3.1K* — among the
  records *Top project — no project: …* and *Top project — other projects: …* —, where they read *Project other
  projects: …*. A folder that is really named *other projects* keeps its own row.
* **The twenty-seven languages beyond English and German carry every text 1.15 added or changed**, translated by an
  AI agent and read again by further AI agents, not by native speakers.

### Fixed

* **Every clock that may lie on another day names it.** The pace explanation's measuring line names the day its
  phase ends once that is a day or more ahead — *Measuring until 20 % of the window has passed (Tu 14:00)*, which a
  seven-day window can reach with `tokenPace.pace.minElapsedPercent` above 14.3 —; the prompt cache's last reading
  names the day it expired (*expired at 2026-09-28 22:10*), and the local estimate the day of its first counted hour
  after midnight. German writes „abgelaufen: …" and „erstmals gezählt: …".
* **A figure stays with its label and its word in a narrow sidebar.** `CV 0.36`, `P90 12 min`, `21 days` and their
  translations no longer break between the figure and its name or its noun, in every language; a figure after an
  ordinary word of a sentence may still start the next line.
* **A names switch made while VS Code was closed is noticed.** Switching `tokenPace.showProjectNames` to `basename`
  while VS Code was closed reads the transcripts again at the next start, and the names come back; the log says
  *Project names were switched to "basename" while VS Code was closed — re-reading the transcripts.* A window that
  only displays another window's figures shows them as that window keeps them, and reads again when it takes over. A
  switch made across the update from 1.14 is not noticed — *Re-read Token History* brings the names back.

### Privacy

* **Nothing new is read.** The card's line is made from the reading's origin and the setting, the clocks from times
  already held; no field of a transcript, a Codex rollout, `~/.claude.json` or a credentials document is read that
  1.14 did not read.
* **The snapshot records the names setting** its project table was built under — `basename` or `hash`, a setting's
  value, never a name —, and only while attribution is on: under `none` the snapshot is what 1.14 wrote. It is in no
  export, log line, report or notification.
* **The question leads into the existing consent.** *Fetch Quota Now* under `auto` fetches nothing and writes no
  setting by itself: the access token is read only after the consent dialog's *Allow*, with `poll` set, as before.

### Internal

* **Snapshot and export unchanged**: `STATE_VERSION` 9, `EXPORT_SCHEMA_VERSION` 5 and `AGENT_TABLES_REVISION` 10. A
  1.14 build reading a 1.15 snapshot passes over the names setting, and a 1.15 build reading a 1.14 snapshot finds
  none and re-reads nothing.
* **The re-key ledger.** 1.15's holds 25 entries since the 1.14.0 release (`l10n/rekey.json`), which the twenty-seven
  languages beyond English and German worked through in one package.
* **The frame's clock lists**: `RESET_CLOCK_KEYS` holds 13 slots in 12 keys, the measuring line's two among them, and
  `CLOCK_STAMP_KEYS` 41 slots in 39 keys, the prompt cache's two expiries and the local estimate among them; one test
  holds the six languages' one reset form, another keeps `tokenPace.quotaSource`, `auto`, `cache` and `poll` as
  written in every language's quota texts.
* **`FIGURE_LABEL_KEYS`** lists the 14 page texts whose figure follows its name without a colon, 18 places in all —
  a list, not a guess about which word is a label.
* **The dashboard harness** draws the quota card's line and its button in every language, right to left in Arabic,
  Hebrew and Persian too — 677 probe files —, and holds every figure with its word at the narrowest sidebar.

## 1.14.0 — 2026-12-04 (first published with 2.1.3)

**What did this project cost?** With `tokenPace.attribution` switched on, the dashboard's Projects section lists
your projects for the range you chose — their usage, their API cost with the same footnote the models table has,
requests, cache hits, their share, their sessions and when each was last active —, and a row of project chips in the
filter bar narrows the page to the projects you pick. A project is a folder: every Claude Code session started in
it, every agent those sessions ran — also in a worktree — and every Codex session started in the same folder count to
it. It is shown by a salted pseudonym unless you ask for the folder's name, its path is never stored with it, and at
most 200 projects are kept. Beside it the 1.13 leftovers: the 7-day window's explanation names the day of its reset,
the German clock stamps lose their „um", the chips of a narrow sidebar keep their words whole, a label stays with its
figure, lists take each language's separator, and the bar's settings read the fill by the marker.

### Added

* **The Projects table for the range.** The `projects` section — off in the default list, needing
  `tokenPace.attribution` `project` or `session` — is the range's hour, day and month figures grouped by project,
  under the provider switch, the model chips and the project chips: *Project*, *Usage*, *Cost* (with
  `tokenPace.showCost`, `⚠` where a model of the project has no price on file and the models table's mark where one
  was priced from a related model, the price date and sources in the dashboard's footnotes), *Requests*, *Cache hit*,
  *Share* of the range's usage, *Sessions* — the main sessions active in the range, marked `⚠` as a lower bound once
  the range reaches back past the session records kept — and *Last activity*. The largest first; *(no project)* and
  *other projects* after the named ones. The Records section's top projects come from the same figures, with their
  cost, and the Quick Pick and the markdown document carry the table with the same columns.
* **The project filter.** With attribution on, the filter bar has a third row, *Projects*: the projects with usage in
  the range, the largest first, beyond four behind one `projects (N) ▾` button, a chip you filter on always visible
  with `clear` beside it. Pressed chips narrow every section built from the token figures — the summary, the key
  figures, the Tokens section, the chart, the models, the heat map, the hours, the records, the projects and the
  sessions —, together with the provider switch and the model chips; a change of provider keeps them, since a folder
  is the same project in both programs. The quota cards, the agents, the context, the tools, the budgets, the history,
  the data quality and the prompts are about the account or the machine and say under their heading that the filter
  does not apply. Under a chip the Tokens section's `Current 5 h window` and `Current 7 d window` rows are that
  project's local usage in the running windows, summed over whole hours as they always were — up to 60 minutes before
  the window's start, at most one hour in 168 for the seven-day window. The Quick Pick, the markdown document and
  *Copy Usage Summary* state the filter in one line. The chips are toggle buttons in the order they show — Tab reaches
  them, Space or Enter presses one, and the focus stays on it while the page redraws —, and a screen reader reads a
  pseudonym character by character, so `basename` is the setting for names read aloud.
* **One project per folder, for Claude Code and Codex alike.** Claude Code files every session and every agent under
  one directory named after the folder the session started in; Token Pace makes a salted key of that directory's
  name, and of a Codex session's working directory by the same rule, so both programs' work in one folder is one
  project. With `tokenPace.showProjectNames` set to `basename` the folder's name is shown instead, read from a main
  session's line whose working directory is the folder itself and held to letters, digits and `_ . : @ -` — every
  other character a `_`, at most 64 characters; a name with no Latin letter or digit left keeps the pseudonym.
* **At most 200 projects.** Beyond them the least recently active fold into *other projects* at the roll-up, and so
  does a project unused for longer than `tokenPace.retentionDays` — their figures added up there, the totals exact,
  and the table's last line says how many folded. The per-session records are kept for `tokenPace.hourRetentionDays`,
  at most 2000 of them, the newest; until 1.13 they grew without end.

### Changed

* **`tokenPace.showProjectNames` defaults to `hash`**: a project is shown as `p:8f31c0a4e2b1` — the form the setting's
  example has quoted since 1.0, where the views printed the bare twelve digits — until you choose the folder's name. A
  `basename` written in your settings keeps the names.
* **A worktree's agents count to their project.** Until 1.13 every working directory was a project of its own, so one
  repository whose agents ran in seven worktrees made eight projects; now an agent counts to the folder its session was
  started in.
* **Switching names or attribution off reads nothing again.** Back to `none`, the per-project figures fold back into
  one, the totals exact, and the session records and the project chips are deleted; from `basename` to `hash` the
  names are dropped at once. Switching attribution on, or names on, still reads the transcripts once, and a start of
  1.14 with attribution already on reads them once as well, since older snapshots carry no project.
* **A Codex session without a working directory is *(no project)*,** no longer filed under the number of its day's
  directory.
* **The export's schema 5.** The CSV has a last column `project`, always in the header and empty while attribution is
  off, the JSON a `project` on each bucket; both give the label the dashboard shows — the folder's name with
  `basename`, else the pseudonym —, never the key beside a name. Buckets of several projects in one hour are separate
  rows. `sessions[]` holds the sessions active in the range, where it held every record, and two notes say what
  `sessions[]` and `project` are. The files stay English in every language and follow no filter; a reader of the
  columns by name or by position keeps working.
* **Copy Usage Summary follows the project filter** as it follows the provider switch, carries the Projects table
  with attribution on, and its message says so: *usage summary copied as markdown (model names and project labels
  included).*
* **The Records section's note** speaks of sessions alone: *sessions count each session’s whole lifetime, which can
  reach outside this range* — the top projects are the range's now.
* **A full window's explanation names the day of its reset**, a day or more ahead: *exhausted until the reset at Th
  06:00*, where it said *06:00*; a stated reset that has passed names its date.
* **The German clock stamps take a label or brackets.** A time that may lie on another day reads „abgelehnt (14:20)",
  „Der Agent-Hook meldete (14:20): wartet auf Freigabe." or „erschöpft bis zum Reset (Do 06:00)" — never „um" before
  a date; the other languages read their forms again and changed them where their word for *at* takes a clock hour
  only.
* **Lists take the language's separator.** A list of names — models, folders, sources — is joined by `, ` in English
  and German, by `، ` in Arabic and Persian and by `、` in Japanese and Chinese, never by a direction mark.
* **The bar's settings read the fill by the marker**: `tokenPace.timeProgressStyle` and the walkthrough say *fill that
  has not reached the marker* and *fill beyond it*, which holds for a bar drawn from the right as well as from the left.
* **The twenty-seven languages beyond English and German carry every text 1.14 added or changed** — Arabic, Hebrew
  and Persian through the same list as the others for the first time —, translated by an AI agent and read again by
  further AI agents, not by native speakers.

### Fixed

* **The Projects and Sessions sections follow the range**, as their page has said since 1.7. Until 1.13 the Projects
  table summed every session's whole lifetime, whatever the range and the model chips, with no cost; now it is the
  range's figures under the switch and the chips, priced. The Sessions table lists the sessions active in the range,
  under the switch and the project chips.
* **The Activity section's chips broke inside their words** in a narrow sidebar ("usa" on one line, "ge" on the
  next); every chip beside a row's text keeps its words whole and stacks at the row's end.
* **A label and its figure could part** in a narrow sidebar — `Files:` at the end of a line and `4` at the start of the
  next, `share` and `(83 %)` —; the space after a label's colon and before a bracket that opens on a figure holds now,
  in every language, and a reading's age (`2 min ago`) is one run.

### Privacy

* **A project is a salted key, not a path.** The key is twelve hex digits of a hash of a fixed tag, a salt of this
  installation and the folder's directory name; the folder's name is kept only with `basename`, held to the letters
  above where 1.0 kept it as written, and a folder's path never. The snapshot has kept each transcript's path as the key
  of its read position since 1.0 — the pseudonym protects what Token Pace shows and exports, not its own storage.
* **With attribution off nothing of it is read or written.** Until 1.13 the salt was made at every start, whatever the
  setting said; now it is made the first time Token Pace reads with attribution on, and *Clear Stored Data…* deletes it
  with the token snapshot, so the pseudonyms after a re-read cannot be matched with those of an earlier export.
* **The four readers under the read contract.** Of a Claude transcript the directory it lies under, the `sessionId` —
  held to letters, digits, `_` and `-`, at most 64 characters, where 1.0 kept it as written — and, with `basename`
  only, a main line's `cwd`; of a Codex rollout's `session_meta` its `cwd` and `id` beside the `forked_from_id` and
  `thread_source` read since 1.2. The privacy check fails a build that reads another field there, and leak tests find
  no path, no worktree's name, none of a rollout's other text and no salt in any view, export, log or report.
* **What leaves the machine**: an export and *Copy Usage Summary* carry project labels only with attribution on, the
  save dialog and the message say so, and never the key beside a name or the salt. The status bar, the notifications
  and the diagnostics report name no project.

### Internal

* **Snapshot and export.** `STATE_VERSION` 9 and `EXPORT_SCHEMA_VERSION` 5; `AGENT_TABLES_REVISION` 10 is unchanged.
  Under `none` the first start of 1.14.0 rebuilds nothing — a snapshot of version 8 is read as it stands and saved as
  9 —; with attribution on the transcripts are read once, and the log says *The per-project figures of 1.14 need one
  re-read of the transcripts.* Going back to 1.13 after that, 1.13 reads the transcripts itself.
* **The re-key ledger.** 1.14's holds 67 entries since the 1.13.0 release (`l10n/rekey.json`, its count read by a
  test), which the twenty-seven languages beyond English and German worked through in one package.
* **T17 holds the hard wraps.** A translation of a hard-wrapped text keeps the English's number of lines, each at most
  100 characters, and a paragraph keeps its number of lines; nine consent paragraphs in the older languages were
  wrapped again for it.
* **`CLOCK_STAMP_KEYS`** lists the 36 texts whose placeholder may hold a date as well as a time, found by a scan of the
  sources, so a translation there needs a label or brackets; **`PROJECT_LABEL_KEYS`** the three whose placeholder holds
  a project's label, which a translation never inflects; and a static test finds no list in the sources joined by a
  literal comma but the diagnostics report's English data.
* **Tests that name their bound**: 250 synthetic projects fold to 200 with the totals exact, and 2100 session records
  prune to the 2000 newest.
* **The dashboard harness** draws the Projects row and table in every language — pressed, folded and right to left,
  660 probe files —, and holds the chips' words whole and a label with its figure at the narrowest sidebar.

## 1.13.0 — 2026-12-04 (first published with 2.1.3)

**Arabic, Hebrew and Persian, with the dashboard mirrored for them.** Three languages written from right to left join
the flag at the top of the dashboard — Arabic (العربية), Hebrew (עברית) and Persian (فارسی) —, twenty-nine in all,
translated by AI agents from the English text and checked by tests, not by native speakers. Chosen, the dashboard
reads from the right: its sections, tables, range chips, language list, agent tree and details are mirrored and the
quota bars fill from the right, while the charts keep time running from left to right and every figure keeps its marks
where they belong. All three write the digits 0–9 and count days by the Gregorian calendar, so a figure reads the same
in the status bar, on the dashboard and in an export. VS Code's own surfaces stay left to right — VS Code has no
right-to-left layout —, so Token Pace marks its texts in the status bar, its tooltips, the Quick Pick, messages and
dialogs to read in their own order there. Beside it the 1.12 leftovers: the words of the Keychain, Telegram, e-mail
and app-server settings, the German reset times, and the prompt cache's countdown torn in a narrow sidebar.

### Added

* **Three languages written from right to left.** Arabic (العربية), Hebrew (עברית) and Persian (فارسی) — twenty-nine
  languages, thirty lines in the list with *Automatic*. Each switches the status bar and its tooltips, the dashboard,
  the Quick Pick, the markdown document, every dialog and every notification at once, as the flag or
  `tokenPace.language` chooses it; the settings and the command titles follow VS Code's display language, and
  Microsoft has no language pack for any of the three — a community pack for Arabic exists, not tried by the author —,
  so without a pack `auto` shows English and the flag picks them, the settings staying in VS Code's language. The
  Arabic and the Hebrew script are drawn with your system's fonts; Token Pace ships none. The flags are Egypt's for
  Arabic, Israel's for Hebrew and Iran's for Persian, simplified drawings, never mirrored — a flag is not a language,
  and the name stands beside it. **These translations were made by AI agents (Claude Fable 5.1 for Arabic, Claude
  Opus 5.5 for Hebrew and Persian) from the English text, with the German as a second reference, checked by tests for
  completeness, placeholders, marks, the settings' status-bar examples, freshness and the direction — no direction
  mark and no digit of another script in a translation — and read once more by further AI agents, not by native
  speakers**; their register was chosen from common usage, not verified against a style guide, and a wrong or clumsy
  word is a bug to report. The twenty-four other languages name the three and carry every text 1.13 changed, through
  the ledger of English changes, by an AI agent as well.
* **The dashboard mirrored.** In Arabic, Hebrew and Persian the page is laid out from the right — turned at a switch,
  without a reload —: the sections and their texts, the tables with their figure columns at the left edge, the range
  chips and the provider switch, the language list, the agent tree — indenting toward the left, `←` opening a node and
  `→` closing it — with its details, and the quota bars, which fill from the right. The charts are not mirrored, as
  design guidance for right-to-left layouts has it, so time runs from left to right in them: the daily bars, the
  sparklines, the year strip, the hour strip and the weekday grid. Every figure, amount, day, clock time and model or project name is one
  left-to-right unit with its marks where they belong — `~25%`, `⚠ 3.2M` —, and a range the page writes reads from the
  right, with `←`. What a screen reader reads is unchanged: the mirror is the stylesheet's, and the page names its
  language for the screen reader's voice.
* **The digits 0–9 and the Gregorian calendar** in all three languages, chosen or under `auto`: left to itself,
  Persian would print Persian digits and Solar Hijri dates, and Arabic under an Egyptian or Saudi display language
  Arabic-Indic digits. A figure reads the same beside Token Pace's marks, in the status bar, on the dashboard and in an
  export, and *week to date* and *month to date* carry the days they count. The first day of the week stays
  `tokenPace.startOfWeek`'s, in every language.

### Changed

* **Token Pace's texts on VS Code's surfaces carry invisible direction marks in a right-to-left language.** VS Code lays
  out the status bar, its tooltips, the Quick Pick, messages, dialogs, the InputBox and progress notifications from left
  to right in every language; in Arabic, Hebrew and Persian each text Token Pace puts there is marked as a right-to-left
  paragraph of its own and each figure and name in it as a left-to-right unit, so that a sentence beginning with
  *Claude* still reads from the right and `~18 h 46 min` stays whole; an entry's icon stays at its left edge, and the
  bar's glyphs draw from the right. A text copied from there may carry those invisible marks. None goes into a status
  bar entry's or the dashboard's accessible names, the markdown document, the log, the diagnostics report or an export;
  a Quick Pick's line, a message and a dialog's button have no accessible name of their own, and VS Code gives a screen
  reader the text they show, marks included.
* **A notification's title and text begin with a right-to-left mark** in Arabic, Hebrew and Persian, so that a chat or
  push client that takes a message's direction from its first letter lays out a sentence beginning with *Claude Code*
  from the right; the JSON's other fields carry none.
* **The Keychain setting** says that the first read in *a VS Code window* happens only when you fetch by hand — "a
  window" read as a quota window.
* **The Telegram setting** begins *Sending through a Telegram bot* and speaks of "the @name of a public Telegram
  channel": "channel" no longer names Telegram's channel and the notification channel at once.
* **The e-mail setup's hint** writes the setting's field names as code: *Set `host`, `user`, `from` and `to` in
  tokenPace.notifications.email first.*
* **The app-server setting** says that *the app-server* ends when VS Code closes, where "it" could be read as the mode.
* **The German reset times** read „Reset: Do 14:20" instead of „Reset um Do 14:20" in the status bar, the Quick Pick
  and the notifications — a clock that may carry a weekday takes the label form —, and the settings' German examples
  follow („· Reset: Mo 06:00").

### Fixed

* **The prompt cache's countdown** — `4 m 10 s`, `1 h 2 m` — could break between its parts in a narrow sidebar; it is
  one run now, as `~18 h 46 min` is since 1.12.

### Internal

* **Snapshot and export.** `STATE_VERSION` 8, `AGENT_TABLES_REVISION` 10 and `EXPORT_SCHEMA_VERSION` 4 are unchanged —
  the first start of 1.13.0 rebuilds nothing, and every export field means what it did; the exports stay English, with
  the digits 0–9 in every language.
* **Nothing new is read or written.** The three languages are three more of Token Pace's own translation files,
  twenty-eight in all, inside the extension's folder; a language's direction is a constant of the language list, and
  the marks are added where a text is shown, never stored.
* **The re-key ledger.** 1.13's holds 11 entries since the 1.12.0 release (`l10n/rekey.json`, its count read by a
  test), which the twenty-four languages worked through in one package, while the three new languages are whole
  translations from the frozen English and never a pending list.
* **The frame learned right to left before a word was written.** T16 refuses a direction mark, a digit of another
  script, an Arabic presentation form and a turned placeholder in any translation; the arrow rule lets a right-to-left
  language turn `→` into `←`; a fourth synthetic language — every word `كلمة`, under `ar` — runs every rule;
  `RESET_CLOCK_KEYS` lists the texts whose placeholder may hold a clock with its weekday, where a translation needs a
  label rather than a clock-only preposition; `FIELD_IDS_OF_A_KEY` is retired, the e-mail check's ids written as code.
* **The lease's watchdog, named.** `LEASE_RENEW_MS` (30 seconds) and `LEASE_TTL_MS` (three renewals, 90 seconds) name
  what the lease always did, and tests take it over from a window whose process is gone at the next check, and from a
  silent one after 90 seconds, not before.
* **One door to VS Code's messages.** Every message, Quick Pick, InputBox and progress notification goes through one
  module, and a static test finds those calls nowhere else; the one module that writes a direction mark writes it as an
  escape, and a test finds no literal one in the sources.
* **The dashboard harness** probes every language written from right to left, and the smoke test in a real window
  checks the Arabic status bar's marks.

## 1.12.0 — 2026-12-04 (first published with 2.1.3)

**Notifications to your phone, a chat or your mail, a Codex app-server that stays connected, and the macOS Keychain
asked for by name.** Token Pace can now send a short message when Claude Code waits for you, a long turn finished or
a quota window passes your threshold, runs out, resets or is forecast to run out before its reset — to a webhook of
your own or Slack, Discord, Microsoft Teams, Mattermost, Rocket.Chat, to a Telegram bot, an ntfy topic or an e-mail
address; nothing is sent until you set a channel up and allow its host, and a message never holds a prompt, a path, a
project or a session. With quota fetching allowed, one `codex app-server` now keeps running for all your windows and
Codex's rate limits arrive over that one connection, instead of a new process for every check. On a Mac, Claude Code's
access token is looked for in its Keychain item before the credentials file — the consent now says so, and asks once
more if you allowed fetching before —, and a sign-in or sign-out is noticed within seconds. Beside it the 1.11
leftovers: the English page's range chips, a duration torn in a narrow sidebar, the budget entry's percent, the
ellipsis, and VS Code's own words in Turkish and Traditional Chinese.

### Added

* **Notifications** — *Token Pace: Set Up a Notification Channel…* connects a channel: a webhook with Token Pace's own
  JSON, or the same webhook in the format of Slack, Discord, Microsoft Teams (a Workflows webhook), Mattermost or
  Rocket.Chat; a Telegram bot; an ntfy topic; or e-mail through your SMTP server, with STARTTLS or TLS and nothing sent
  before the connection is encrypted. It asks for the address and its secret in boxes that hide what you type, asks
  whether Token Pace may send to that host — the consent names it —, and keeps the secret in VS Code's secret storage,
  never in your settings; it writes no setting, so you list the channel in `tokenPace.notifications.channels` yourself.
  What you hear about is your list in `tokenPace.notifications.events`: `agentWaiting` (Claude Code has waited a minute
  for your permission or answer — needs the agent hook), `agentDone` (a turn of at least two minutes finished — "after
  at least", a lower bound), `quotaThreshold` (a 5-hour or weekly window past `tokenPace.notifications.thresholds`, 80
  and 80), `quotaExhausted`, `quotaReset` (off by default, and only for a reset no more than 30 minutes ago) and
  `paceWarning` (the forecast runs out before the reset, marked `~`); the agent events only while the window is not
  focused, the quota events never from a stale reading. No storm: each event once, one message of a kind per
  `tokenPace.notifications.cooldownMinutes` (10), at most 20 an hour in all, a failed send not tried again, a `429`
  obeyed. The messages are in the language of `tokenPace.language`. **The channels were built from each service's
  documentation and tested against local servers — none of them was tried against the real service by the author
  yet.**
* **Send a Test Notification…** sends a test message to one channel you set up and says whether it went, or why not
  in one word; **Remove a Notification Channel…** deletes a channel's secrets, your consent and its last result.
  *Clear Stored Data…* has an item *Notification channels*, and *Copy Diagnostics* a section `## Notifications` — per
  channel whether it is listed, its secret set, its consent standing and its last result, never a host or an address.
* **The sign-in watcher on macOS.** Beside the credentials file (watched by its size and time since 1.0.0), the
  Keychain item is watched by its modification date — its attributes, never its secret —, so signing in or out of
  Claude Code brings the new figures, or *no token*, within seconds and without a reload.
* **Two more lines in *Copy Diagnostics***: `codex connection — mode … · state …` says which mode of the Codex
  app-server is live, and `credentials — source … · keychain …` where the Claude token came from, by a name.

### Changed

* **The Codex app-server is one standing connection by default.** `tokenPace.codexAppServer.mode` defaults to
  `persistent`: in `quotaSource: poll`, after your consent, the window that fetches keeps one `codex app-server`
  running for the whole editor, waits for its answer to `initialize`, asks every fetch over that connection and takes
  the rate-limit updates it pushes, so while pushes come no fetch is made. A child that exits is started again after a
  growing wait; after five restarts within an hour each fetch starts one of its own until the hour has passed, and then
  the standing one comes back. It ends when VS Code closes, when another window takes over fetching, when fetching is
  switched off and when the mode or `tokenPace.codexBinary` changes. `oneShot` keeps the old way — a child per fetch.
  The setting is machine-scoped now, so a workspace cannot choose it for you. A consent given before stays valid:
  keeping the child running sends nothing anywhere. The standing connection was tested against a stand-in app-server,
  not against a signed-in Codex, by the author.
* **On macOS the Keychain comes before the credentials file.** The order is `CLAUDE_CODE_OAUTH_TOKEN`, the Keychain item
  `Claude Code-credentials`, then `~/.claude/.credentials.json` — a file there may be another setup's leftover of
  another account; Linux and Windows are unchanged. The Keychain is read only after you allowed it: the network dialog
  names it now, and if you allowed fetching before, *Fetch Quota Now* asks once more. Its first read in a window happens
  only when you fetch by hand, because macOS may ask whether `security` may use the item — choose *Always Allow* —, and
  fetches in the background read it only after such a read brought the token within a second; a fetch by hand waits up
  to 30 seconds for macOS's question. **The Keychain path is untested on macOS by the author.**
* **Alerts are called alerts.** The in-editor popups of `tokenPace.alerts.*` are *alerts* in every settings sentence,
  and a *notification* is only what leaves VS Code; the German Alerts category reads „Warnhinweise“, and ten of the
  other languages renamed theirs too, because the old name is now the notifications' word — a reader who knew it finds
  the new one in the settings' list of categories.
* **The English page's words.** The range chips say *week to date*, *month to date* and *last month*, and the chart's
  metric menu *cache read*, where the English page printed the internal names.
* **The budget entry** writes its percentage as the quota entries do — `budget 63%`.
* **The ellipsis.** English puts no space before it — *Loading…*, *Reading token history…* —, as VS Code does; every
  other language follows its own typography.
* **"Record" means a record.** Below three weeks the weekday grid's caption says *based on 1 week — a single
  observation, not a habit* or *based on 2 weeks — observations, not yet a habit*, and the attribution setting deletes
  the per-session *data*.
* **Turkish and Traditional Chinese use VS Code's own terms** — *Uzantı Konağı* for the extension host, 延伸模組,
  延伸主機 and 受限模式 for an extension, the extension host and Restricted Mode.
* **The twenty-four languages beyond English and German carry every text 1.12 added or changed**, translated by AI
  agents and read again by further AI agents — not by native speakers; the macOS Keychain's name and its buttons are
  written as each agent believed macOS shows them, not checked on a Mac.
* **The JSON export's note** on `listCostUsd` names its exception: where a custom price alone priced a model, it equals
  `costUsd`.

### Fixed

* **A Codex app-server started for fetching kept running after fetching was switched off** — `quotaSource` no longer
  `poll`, or *Reset Network Access Decision* — until the window closed; now it ends at once.
* **In persistent mode every fetch started a second, one-shot child** beside the standing one; a fetch now asks the
  connection, and starts a child of its own only while the standing one restarts or has restarted too often.
* **After five restarts the standing app-server stayed off for the rest of the session**; it comes back once the hour
  has passed.
* **A duration broke between its parts in a narrow sidebar** — "~18 h" on one line and "46 min" on the next, in nine
  languages; `~18 h 46 min`, `3 d 4 h` and `49 min 00 s` are one run each now.
* **A label ending in a halfwidth form** (`｡`, `､`, halfwidth Hangul) got no space before its value; it is spaced like a
  plain colon now, and only the full-width forms carry their own blank.
* **The English page printed `thisWeek`, `thisMonth`, `lastMonth` and `cacheRead`** in its extra range chips and the
  chart's metric menu.
* **A threshold alert could come again within one quota window** when Claude Code's reset time jittered between
  readings; a reset time within 30 seconds of the one an alert already named is the same cycle now.
* **Without a `codex` executable** the search for it ran at every check of every window that fetches; a miss is kept
  for five minutes, or until `tokenPace.codexBinary` changes.

### Privacy

* **The consent now names the Keychain.** Since 1.0.0 the macOS Keychain was read after a consent whose text named only
  the credentials file; the dialog now names every place the token is read from on your platform, and on macOS a
  consent given before 1.12 does not cover the Keychain — it is asked for once more, inside *Fetch Quota Now*, never
  unprompted.
* **The credentials' three fields under a contract row.** Of the credentials document only `claudeAiOauth`, its
  `accessToken` and its `expiresAt` are read, and the privacy check fails a build that reads another; the token is
  still read, used once and dropped — never refreshed, logged or written, not to the Keychain either.
* **Notifications leave the machine only as you set them up.** A message is built from an allow-list of twelve fields —
  the event, the provider or program, the window's label and kind, a percentage, the kind of wait and times — and the
  privacy check holds its builder to them: never a prompt, a transcript line, a path, a project, a session's id or name,
  an agent, a plan, an account, a token count or a cost. The hosts are the ones you configure, each named by its
  consent and compared at every send — a changed host sends nothing until you allow it — plus one literal, Telegram's
  `api.telegram.org`, on the privacy check's allow-list. The secrets stay in VS Code's secret storage under six fixed
  keys; nothing is read back from a channel but whether it accepted the message.
* **Every network call site is in a table.** The privacy check now holds every place in the source that can reach the
  network — the quota fetch, the notification channels' one fetch, the SMTP connection — to a table with the kind of
  host each reaches and why; a fetch, a socket or a network module anywhere else fails the build.

### Internal

* **Snapshot and export.** `STATE_VERSION` 8, `AGENT_TABLES_REVISION` 10 and `EXPORT_SCHEMA_VERSION` 4 are unchanged —
  the first start of 1.12.0 rebuilds nothing, and every export field means what it did.
* **The re-key ledger.** 1.12's holds 121 entries since the 1.11.0 release (`l10n/rekey.json`), which the twenty-four
  languages worked through as pending lists, six at a time; `node scripts/nls-sources.mjs --check --strict` is the gate
  again since the join. None of it ships.
* **The frame learned 1.12's names before its texts were written** — the environment variable, the Secret Service,
  the channels' services and the protocols —, reads a product name across a line break, lists the texts whose
  placeholder is a session's name (the page's own `tr()` calls included), lets a key that names a setting's fields by
  their ids keep them in English, and holds what a language keeps: a name never translated, no markdown mark in a
  notification text that its English lacks.
* **Tests with a real child and real sockets.** The app-server's tests start a stand-in `codex app-server` and assert
  it gone after every end; the channels' tests post to local HTTPS and SMTP servers with throwaway certificates; no
  test reaches the network.
* **The dashboard harness** checks that a duration's parts stand on one line at the narrowest sidebar in every
  language, and reads the English chip and metric words on every page.

## 1.11.0 — 2026-12-04 (first published with 2.1.3)

**Twenty-six languages, the records the dashboard still lacked, and a price table you can audit.** Twelve
more languages join the flag at the top of the dashboard — Nederlands, Українська, Svenska, Norsk, Dansk,
Suomi, हिन्दी, Bahasa Indonesia, Tiếng Việt, Ελληνικά, Magyar and Română —, translated by AI agents from the
English text and checked by tests, not by native speakers, as the twelve of 1.9 were; typing a letter in the
open list jumps to the next language. The Records section gains four tables: the most expensive days, the
longest and the largest Claude Code sessions, and the hours with the most cache written. Every figure of
API cost now says where its price came from — the tooltips name the price table's check days and source
pages beside every cost table, the cost column's head says *API cost (your rates)* while your own rates
apply, and an export carries the list price beside your figure with the day of the rule each was priced by.
Beside it the 1.10 leftovers: a Chinese stacked table's double gap, a forecast warning that could say
"before it resets (reset due)", the "both" reset format in Japanese, Korean and Chinese, and what
`resetHourCycle: auto` follows.

### Added

* **Twelve more languages.** Nederlands, Українська, Svenska, Norsk, Dansk, Suomi, हिन्दी, Bahasa
  Indonesia, Tiếng Việt, Ελληνικά, Magyar and Română — twenty-six languages, twenty-seven lines in the
  list with *Automatic*. Each switches the status bar and its tooltips, the dashboard, the Quick Pick, the
  markdown document and every dialog at once, as the flag or `tokenPace.language` chooses it; the settings
  and the command titles follow VS Code's display language, and VS Code has a language pack for Hungarian
  only (last updated for VS Code 1.48, 2020) — for the other eleven `auto` shows English and the flag picks
  them, the settings staying in VS Code's language. Norwegian is Bokmål (`nb`). Devanagari and Greek are
  drawn with your system's fonts; Token Pace ships none. **These translations were made by AI agents
  (Claude Opus 5.5) from the English text, with the German as a second reference, and checked by tests for
  completeness, placeholders, marks, the settings' status-bar examples and freshness — not by native
  speakers**; their register was chosen from common usage, not verified against a style guide, and a wrong
  or clumsy word is a bug to report. The twelve languages of 1.9 carry every text 1.11 added or changed,
  through the ledger of English changes, by AI agents as well.
* **Four Records tables.** The `records` section — off by default, `records` in
  `tokenPace.dashboard.sections` — ranks, after the top models, projects and sessions: *Most expensive
  days*, the range's days by their API cost at your configured rates, a day whose cost is a lower bound
  marked `⚠` (it holds usage without a price on file, or the transcripts on disk begin that day); *Longest
  sessions* and *Largest sessions*, the Claude Code sessions of the last 7 days that are no longer active
  — no counted line for 10 minutes — by the time from their first counted line to their last, pauses
  included, and by their usage, their own and their agents', each named by its start and the first eight
  characters of its id (`Tue 14:20 · 9d0eb37a`), a session still active counted in a note and not ranked;
  *Hours with the most cache written* — hours, not requests: the hour buckets by the tokens written to
  the prompt cache, with the part written for one hour, what those writes cost and the models that wrote
  them, since a large cache write is usually a cold start, a new conversation or a compaction and one hour
  can hold several. `tokenPace.dashboard.topN` rows each (the setting that caps every Records table); the
  Quick Pick and the markdown document carry the same rows; nothing is stored, so a rescan that reads fewer
  transcripts shows fewer records, never an old one.
* **Type-ahead in the language list.** In the open list a letter moves the focus to the next language
  whose own name or name in your language begins with it, round the list — `h` reaches *हिन्दी*, then
  *Magyar* —; nothing is chosen by it, Enter or Space still chooses.

### Changed

* **Every tooltip with an API cost names the price table's check days and sources**, whether or not
  `tokenPace.tooltipExplanations` is on: under the cost tables of the quota entries, the tokens and cost
  entries and the budget entry one line says *Prices as of …*, the rows checked later, *your configured
  rates* whenever your multiplier or custom prices apply, and *Price sources: docs.claude.com,
  platform.claude.com.* — the pages the tooltip's own providers' prices were read from, by host name; a
  Codex tooltip names no Claude row. The dashboard's footer names the pages beside the days the same way
  (*Price sources: docs.claude.com, platform.claude.com, developers.openai.com.*, under a provider view
  that provider's own), and *Copy Usage Summary*, the Quick Pick and the markdown document print it.
* **The cost column's head says whose rates.** While `tokenPace.pricing.multiplier` is not 1 or
  `tokenPace.customPrices` applies, every *API cost* column of the dashboard is headed *API cost (your
  rates)*, and the key figures' *API equivalent* explains itself as *what the same tokens would have cost
  through the API at your configured rates*.
* **The exports carry the list price beside your figure** — schema 4. After `priced` the CSV gains
  `listCostUsd` (the same usage at the published list price: multiplier 1, no custom price), `priceFrom`
  (the day the price rule used was read) and `priceApproximate` (`true` where no rule covered the bucket's
  day and the nearest one was used); the JSON the same per bucket, `listCostUsd` in `totals`, and in
  `pricing` the rows checked after the table's day (`checked_later`, every provider's) and the source pages
  as host names (`sources`). An unpriced bucket leaves all three empty; where a custom price alone prices a
  model the table does not know, the list amount equals your figure — a discount against a price never
  published would be an invention. Everything versions 1–3 wrote is still there and still means the same
  thing; a reader of schema 3 reads the same values from a schema 4 file.
* **`tokenPace.resetHourCycle: auto` says what it does**: *Follow the operating system's clock format (the
  locale the extension host runs under), not the language of Token Pace's texts* — it never followed the
  display language, and the settings said so.
* **The Records section waits for the history.** During the first scan, a re-read and the replay of the
  agent tables it says *Reading history…* and shows no record at all — no peak day, no streak, no table —
  so that no record is read from half a history.
* **The settings' `records` and `dashboard.topN` sentences** name the four new tables.

### Fixed

* **A stacked table's label in Chinese** left a double gap after its full-width colon `：` at the
  narrowest side bar; the page now writes one space after a plain colon and none after a full-width one,
  whose glyph carries its own blank — one gap in every language.
* **A forecast warning could say "before it resets (reset due)"** when a window's reset had already
  come before the reading was judged; such a window raises no forecast warning now — the next reading
  brings the new window.
* **The "both" reset format in Japanese, Korean and Chinese** now places its own brackets and verb:
  `06:00 にリセット（2h14m 後）`, `06:00 초기화(2h14m 후)`, `06:00 重置（2h14m 后）` and `06:00 重設（2h14m 後）`
  — the countdown used to be joined with ASCII brackets in every language, and the settings' example of
  each language quotes what its bar prints. English and German print what they printed.

### Privacy

* **Twelve more of Token Pace's own files** are read: the translation file of each new language,
  `l10n/bundle.l10n.<id>.json` inside the extension's folder — twenty-five translation files in all, each
  shipped with the extension, its name built from the registry's id only, never from the setting's text;
  nothing of yours, nothing of another program, nothing over the network.
* **The longest and largest sessions are named as the Agents section names them** — a weekday, a time
  and the first eight characters of the session id; never a project or a path. A test puts a project name
  into the session index's key and an agent's file and finds it in no record, no Quick Pick item, no
  markdown document and no export.
* **The exports' new fields** are dollar amounts, ISO days, `true` or empty, and host names from a
  constant in the code — never a path, a URL with a path, or a session or project name the export did not
  already carry.

### Internal

* **Snapshot and export.** `STATE_VERSION` 8 and `AGENT_TABLES_REVISION` 10 are unchanged — the first
  start of 1.11.0 rebuilds nothing —; `EXPORT_SCHEMA_VERSION` 3 → 4 for the fields above.
* **The re-key ledger.** `node scripts/l10n-rekey.mjs --start <sha>` begins a version's ledger at the tree
  as it is; 1.11's holds 67 entries since the 1.10.0 release (`l10n/rekey.json`, its count read by a test),
  which the twelve languages of 1.9 worked through as pending lists, while a new language is a whole
  translation from the frozen English and never a pending list. `node scripts/nls-sources.mjs --check
  --strict` is the gate from the join on. None of it ships.
* **The frame learned the new scripts before a language was written.** Ukrainian, Greek and Hindi join
  the languages of another script; the heat map's weekday words are counted in grapheme clusters, not code
  points (`शुक्र` is two on the screen and five code points); `”` may open a quotation (Swedish, Finnish);
  the Greek ano teleia is refused, since NFC turns it into the separator `·`; and a third synthetic
  language — the English with every word turned into `शुक्र`, under `hi` — runs every rule.
* **The reading pass after the translations** changed 197 values in 23 of the 24 languages beyond English
  and German where an AI reader named a fact of the language — a gender, a case, what a pronoun refers to
  — with the English frozen; the questions only a native speaker can settle stay open.
* **The dashboard harness** probes every language's default page, Prompts page and Records page — 551
  probe files —, measures every character of every page in another language than English against a
  font's missing-glyph box, and holds the picker's flag to the registry's.

## 1.10.0 — 2026-12-04 (first published with 2.1.3)

**A prompt list that types into Claude Code's and Codex's terminals, and the 1.9 leftovers in every
language.** A new dashboard section, *Prompts* — off by default, added with `prompts` in
`tokenPace.dashboard.sections` — holds your own prompts, starting with three Token Pace ships: *Status
table*, *Keep the cache warm* and *Stop after this task*. A double-click on one, its send button or
Ctrl+Enter types its text into the VS Code terminal of this window that runs Claude Code or Codex and
presses Enter — always on your click, never on its own —, and where Token Pace cannot tell a Claude Code
at work from one waiting for your answer in a dialog, it asks first. A click opens a prompt's title and
text to edit; the list lives in one file of the extension's storage and nowhere else. Beside it, what 1.9
left for the twelve languages: the settings' examples say what the status bar prints in each language,
decimals follow the language everywhere on the page, a figure stays with its unit and a percentage with
its verdict at the narrowest width, and every text 1.10 added or changed reached the twelve languages —
translated by AI agents, as in 1.9, and not reviewed by native speakers.

### Added

* **The Prompts section.** `prompts` in `tokenPace.dashboard.sections` — not in the default; add it
  where you want it, first for the quickest reach — shows your own list of prompts. It starts with three
  Token Pace ships, each a title and a one-line text: *Status table* (`Show the current progress in a
  clear table. Columns: step/status | description | model | duration | expected to finish.`), *Keep the
  cache warm* (the keep-warm line, `Ignore this message. No action. No response.`) and *Stop after this
  task* (`Stop after the current task and do not start any new work.`). Until you edit one, a shipped
  prompt's words follow the language of Token Pace's texts — the keep-warm line stays English in every
  language. A click on a prompt opens its title and text in place (after 300 milliseconds, so that a
  double-click sends instead); Enter or leaving the fields saves, Escape leaves the prompt as it was,
  *Delete* asks in the page first, *Move up* and *Move down* reorder, *New prompt* adds one. A title has
  1 to 80 characters, a text 1 to 2000 on one line — a line break becomes a space, since a typed line
  break would send the first line on its own —, the list holds at most 50 prompts, and a text that starts
  with `!` is refused: it would run a shell command in Claude Code. A text that starts with `/` is a slash
  command and is shown in the editor font. The section stays on the page whatever the provider switch
  shows and no chip filters it; the Quick Pick and markdown modes of the dashboard have no prompts.
* **Sending.** A double-click on a prompt, its send button or Ctrl+Enter (⌘+Enter on a Mac) types the
  prompt's text into the terminal of this window that runs Claude Code or Codex and presses Enter: the
  active terminal when it is one, else a pick of exactly those terminals, each named by its place in the
  window's list — *Claude Code — terminal 2 of 3* — with *ready*, *sending asks first* or *not now*
  beside it; never another terminal, never a terminal of another window, never the Claude Code
  extension's own panel, which no extension can type into. The text and the Enter are two writes, 200
  milliseconds apart — typed in one piece with its Enter, a longer text sits in Claude Code's input box as
  pasted text, unsent. **Anything you typed in that terminal and did not send goes with the prompt**; the
  section's first line says so, always. After the send the terminal is shown, the keyboard stays on the
  dashboard, and the section says *Sent to Claude Code in terminal 2 of 3.* for ten seconds. Sending was
  tried with Claude Code (2.1.282 and 2.1.283) only; Codex is recognised by the same shell-integration
  rule and was not tried.
* **When Token Pace asks first, and when it does not send.** Before anything is typed, the terminal and
  — for Claude Code — every session of its folder are checked from facts Token Pace keeps anyway. Where a
  send is known to be unsafe it does not send and says why: in Restricted Mode; while it reads the
  transcripts; with no such terminal; while the agent hook reports a permission request open in a session
  of that folder (the text and Enter would answer it); and while the Claude Code in that terminal has not
  written a line since it started — a fresh `claude` showed three dialogs of its own before its prompt was
  empty, the folder-trust question with *No, exit* highlighted among them, and a text typed into a dialog
  answers it and is lost. Where the transcript cannot tell Claude Code at work from Claude Code waiting in
  a dialog — an open tool call, a reply that did not end its turn, an agent of the session running,
  another session of the same folder busy, a Claude Code whose start Token Pace did not see (after a
  window reload, say), a terminal whose folder VS Code does not report, and Codex, of whose state Token
  Pace reads nothing — it asks first: *Send “Status table” anyway?* with the reason and what an Enter would
  do to an open dialog; *Send anyway* sends, after every check has run once more. Nothing of your answer
  is kept. A prompt that comes while Claude Code works is queued by Claude Code and taken after the turn —
  what *Status table* and *Stop after this task* are for.
* **`Token Pace: Restore Default Prompts`** — in the Command Palette, and the section's button while a
  shipped prompt is missing — adds every shipped prompt missing from the list, at its end, in their
  order; a shipped prompt you edited stays as you wrote it. *Clear Stored Data…* lists the prompt list
  and, deleted, returns it to the three shipped prompts.
* **The `/loop` variant.** Edit the keep-warm prompt's text to `/loop 30m Ignore this message. No
  action. No response.` and Claude Code, its own scheduler, repeats the line every 30 minutes for as
  long as the session runs — in a test it became one scheduled task. The documentation says why 30
  minutes, what every run costs, and how to stop it.
* **Keyboard and screen readers.** Every prompt is two Tab stops, the prompt and its send button: Enter
  or Space opens the fields, Ctrl+Enter sends; a key held down acts once. A screen reader hears the list
  as *Prompts*, a prompt by its title, described by its text and *Enter edits it, Ctrl+Enter sends it.*,
  and the outcome of a send once, politely; where a prompt would go, and whether it goes, asks first or
  not now, stands in words, never in a colour alone.

### Changed

* **The settings' examples of the status bar say what the bar prints.** `Time left — “CC 5h 25% ·
  resets 2h14m”`, `Both — “CC 5h 25% · resets at 06:00 (in 2h14m)”`, `Today — “Σ 3.1M · today”` — with
  the word `resets`, the period the bar adds, in every language's own words (a German bar says `· Reset
  in 2h14m`, `Σ 3,1M · heute`), and a test holds each language's examples to what its bar builds for the
  same fixture. A settings description said the period is named in the summary entry's text only outside
  `today`; the bar always names it.
* **Decimals follow the language on the page.** A key figure's change (`▼ -0,7%` in German), the plan
  factor (`×0,4`), the heat map's variability (`CV 0,35`), a band's share in the chart's tooltip, a span
  under ten hours (`2,5 h`) and the file sizes *Clear Stored Data…* lists (`12,3 kB`) take the language's
  decimal mark; the CSV and JSON exports and the diagnostics report keep the `.`.
* **A window's percentage stays with its verdict.** At the narrowest side bar a window row's figure no
  longer stands alone on a line: verdict and figure wrap together, at the row's right, in every language.
* **The keep-warm countdown's screen-reader label** says *press to cancel* — `Keep-warm line for {0} in
  {1} seconds, press to cancel` —, and each language uses its own verb for pressing a control.
* **Whole sentences where pieces were joined, and clearer words.** The alerts' *runs out* sentences are
  one sentence each in every language (1.9 slotted `in ~2h14m` or `imminently` into them); the summary's
  cache sentence likewise; the context tooltip says *This is the current session's context, as the status
  line reports it — not an account figure, and not comparable to a quota window.*; the Models table says
  *Avg turn time*; the 7-day block's data-quality line says *Agent entries, last 7 days* — an agent entry,
  not a record, which is the Records section's word —; the retrospective's line reads *Share of complete
  cycles that hit the limit: {0} · Avg unused at the reset: {1}*; and the calendar table's column is
  *Active days*, so that *Active* is only ever a session's state.
* **The twelve languages** — Français, Español, Português (Brasil), Italiano, 日本語, 한국어, 简体中文,
  繁體中文, Русский, Türkçe, Polski and Čeština — carry every text 1.10 added or changed, the Prompts
  section's among them: each change went into a ledger of English changes that every language worked
  through, and tests hold that no text and no settings sentence was skipped. The open questions the 1.9
  translations had left per language were decided as well. **This work was again done by AI agents from
  the English text, with the German as a second reference, and checked by tests — not reviewed by native
  speakers.** Turkish keeps the percent after the number (`25 %`), although Turkish typography puts it
  first: a documented limit.
* **The trust statement** in the Extensions view names the two things Token Pace types into a terminal —
  the opt-in keep-warm line, and a prompt of the Prompts section when you send it yourself — and that
  both are disabled in Restricted Mode.

### Fixed

* **The rolled-up bucket sentence** in the data-quality section is singular where it counts one:
  `1 rolled-up bucket in this range has no hour left and is not in the profile`.
* **A figure torn from its unit** at the narrowest side bar — a Korean or Chinese *2 min ago*, a Polish
  unit, the summary's `54 %` — stays with it; an ISO day no longer breaks at its hyphen; and a
  sparkline no longer touches the descenders of the line above it.
* **The stacked tables' colon** is the language's own: `Période :` with a no-break space in French, the
  full-width `：` in Simplified and Traditional Chinese, the plain `:` elsewhere — 1.9 wrote `: ` for
  every language.
* **The summary's cache sentence** in Japanese and Chinese takes the language's own punctuation: it is a
  whole sentence per language now, where 1.9 joined its parts with `, ` and ASCII parentheses.
* **The keep-warm line waits while the transcripts are read.** During the first scan after the window
  opened, a re-read or the replay for the Agents tables the sessions' records are rebuilt, and a check
  could pass a folder whose busy session was still being read: no countdown starts and none ends with
  its line until the reading is done (`reading`, check 14 of the keep-warm line).

### Privacy

* **One file of your own is written**: `prompts.json` in the extension's storage — your prompt titles
  and texts, nothing else: no time, no session, no terminal, no path, no count of sends — only when you
  change the list, whole, a temp file and then a rename. Your titles and texts are shown on the dashboard
  and typed into the terminal you send one to, and reach nothing else: not the log, not the diagnostics
  report (not even a count), not an export, the summary, the usage document or Quick Pick, the status bar
  or a notification's text. The file is not synced, has no export and no import, and *Clear Stored Data…*
  lists and deletes it.
* **The terminals are watched for the Prompts section** as they are for the keep-warm line — by one
  watch that listens while the keep-warm line may act or while the dashboard lists the Prompts section
  in a trusted workspace, and to nothing otherwise. It reads what VS Code's shell integration reports: an
  open command's line, confidence and folder, VS Code's word for what runs in a terminal (`claude` or
  `codex`), and — new — the folder the shell reports for a terminal whose Claude Code or Codex started
  before Token Pace listened, `shellIntegration.cwd`, read only for such a terminal, only when a prompt is
  sent or the section is built, only to compare it with the sessions' folders, and kept by no one. Never a
  terminal's name, its output, its environment or its process; a terminal is named by its place in the
  window's list. Of a Codex session's own state nothing is read.
* **The second thing Token Pace ever types into another program's input** is your prompt — only on
  your own click, never by a timer, a command, a link or a notification, at most one per second, never
  in Restricted Mode, with nothing read back from the terminal. Whether it goes at once, asks first or
  does not go is decided from facts Token Pace keeps anyway — a session's first and newest reply, how the
  newest ended, whether a line of yours came after it, whether an agent of it runs, and with the agent
  hook a permission request — compared at the send and never shown as figures, logged beyond a check's
  code, stored or exported.
* **The extension's exported API** answers the Prompts section's send check (`promptSendCheck`, a seam
  for the extension-host test) only while the host runs in test mode; in a normal window it answers
  `notListed` before reading anything, so no other extension can learn a session's state through it.

### Internal

* **Snapshot and export.** `STATE_VERSION` 8, the export's `schema_version` 3 (`EXPORT_SCHEMA_VERSION`
  3) and `AGENT_TABLES_REVISION` 10 are unchanged: nothing of the snapshot or of an export changes, and
  the first start of 1.10.0 rebuilds nothing.
* **One watch of the window's terminals** (`src/terminalWatch.ts`) serves the keep-warm line and the
  Prompts section; the keep-warm checks it reuses are exported from `src/keepWarm.ts`, not copied, and
  the send decision is a pure function of its own (`src/promptSend.ts`). The keep-warm line gains a
  fourteenth check, `reading`, run right after the first.
* **The re-key ledger.** An English text is its own key, so a changed sentence used to turn twelve
  languages red at once; 1.10 records every English change in `l10n/rekey.json` (115 entries for this
  release) and `scripts/l10n-rekey.mjs` carries each into the twelve languages' files as a pending
  item, which the language's own package works through. Two rules join the frame: T14 (the pending
  lists — none may be left at the join) and T15 (the settings' bar examples are what the bar prints).
  `node scripts/nls-sources.mjs --check --strict` is the gate from the join on. None of it ships.
* **`decimalText`** writes every decimal of the page through `Intl` after rounding as before, so the
  English output is byte for byte what 1.9 printed; CSS geometry and machine output keep the `.`.
* **The read contract** of `npm run check:privacy` gains six rows: `prompts.json` (`v`, `prompts`; an
  entry's `id`, `title`, `text`), a terminal's `shellIntegration`, its `cwd` and its `fsPath`, and the
  one `sendText` of a prompt.
* **The dashboard harness** checks the Prompts section in every language on disk at the narrowest
  width, the layout rules of this release on every language page, and no longer builds a check on an
  empty prefix of a translated message.

## 1.9.0 — 2026-12-04 (first published with 2.1.3)

**Token Pace in fourteen languages, switched at the top of the dashboard.** A flag beside the
provider switch opens the list of languages — English, Deutsch and, new in this release, Français,
Español, Português (Brasil), Italiano, 日本語, 한국어, 简体中文, 繁體中文, Русский, Türkçe, Polski and
Čeština —, and a choice turns the status bar, the dashboard, the Quick Pick, the markdown document
and every notification and dialog from then on into that language at once, without a reload. The
twelve new languages were translated by AI agents from the English text, with the German as a second
reference, and checked by tests for completeness, placeholders and marks; they were not reviewed by
native speakers. The settings and the command titles keep following VS Code's display language,
which VS Code reads when it starts. And the opt-in keep-warm line is no longer held back for up to a
week by a session of the same folder that was left behind.

### Added

* **The language picker.** At the end of the dashboard's top row, beside `Claude Code · Codex · All`,
  a button shows the flag of the language the texts are in — the US flag for English. A click, or
  `Enter`, `Space`, `↓` or `↑` on it, opens the list: `Automatic — as VS Code (English)` first, then
  every language, each with its flag, its own name and, where the two differ, its name in the
  language you read now (`Deutsch · German`); the chosen line carries a ✓. In the list `↓` and `↑`
  move, `Home` and `End` go to the first and the last line, `Enter` or `Space` chooses, `Escape`
  closes it and `Tab` leaves it without a choice; nothing is chosen by moving. A screen reader hears a
  menu button, `Language: English (automatic)`, and each language by its name, in its own voice where
  it has one; the flag is decoration. A choice switches at once, without a reload: the page keeps its
  scroll position and the focus goes back to the flag, and the status bar with its tooltips, the
  Quick Pick, the markdown document and the agent hook's setup document follow; notifications, dialogs
  and consents are in the new language from then on. Two lines under the open list say what cannot
  follow — `Token Pace's own texts switch at once. The settings, the command titles and the
  walkthrough follow VS Code's display language (Configure Display Language).` — and who translated.
  The flags are small drawings shipped inside the extension, the same on every system with no font
  and no download; in a High Contrast theme they keep their colours and get an outline.
* **Twelve languages**: Français, Español, Português (Brasil), Italiano, 日本語, 한국어, 简体中文,
  繁體中文, Русский, Türkçe, Polski and Čeština, beside English and German — every text Token Pace
  draws, with numbers and dates in that language's formats, and, for a VS Code whose display language
  is one of them, the settings' descriptions, the command titles and the walkthrough's titles as well.
  **They were translated by AI agents from the English text, with the German as a second reference,
  and checked by tests for completeness, placeholders and the marks `~`, `⚠`, `≈` and `–` — they
  were not reviewed by native speakers.** The tests hold every language to the same rules: every text
  translated, every placeholder and mark kept, no code, setting or command name translated, no English
  sentence left behind, no exclamation mark; they cannot tell a good word from a clumsy one. A wrong or
  clumsy word is a bug — please report it on the
  [issue tracker](https://github.com/mfvdp/VS-Code_Token-Usage/issues), with the language, the text
  and where you saw it. The notation of the bar and the page is the same in every language: `45m`,
  `2h14m`, `4 m 10 s`, `K`, `M` and `G`, the `$` of an amount, `1 h TTL`, the ISO day and the marks.
  The debug log, the diagnostics report and the CSV and JSON exports stay English.
* **`tokenPace.language`**, the setting the picker writes: `auto` — the default, VS Code's display
  language, and English where Token Pace has no translation for it — or one of `en`, `de`, `fr`, `es`,
  `pt-br`, `it`, `ja`, `ko`, `zh-cn`, `zh-tw`, `ru`, `tr`, `pl`, `cs`, which the settings UI offers
  by each language's own name. It has the application scope: always your user settings, never a
  workspace's, so a cloned repository's `.vscode/settings.json` cannot switch your language. A value
  that is none of these counts as `auto`, and the log says so. VS Code reports its display language
  only while that language's pack is installed, so `auto` gets English without one; choosing a
  language in the list needs no language pack.

### Changed

* **The weekday in front of a clock time** — a reset more than a day away, as the status bar shows
  it with `tokenPace.resetFormat` set to `absolute` or `both` and the markdown view beside a window —
  is the language's own short name in every language but English and German (`lun.`, `pon.`, `Pzt`, `seg.`, `月`, `周一`). 1.8 cut every
  language's to its first two letters, which turned Polish `pon.` into the word `po`. English and
  German keep their two letters, `Mo 06:00`.
* **Copy Diagnostics** names the language in a line of its own, `setting auto · shown de · VS Code
  de`: the setting, the language whose words are shown and VS Code's display language. The report
  itself stays English.

### Fixed

* **A day label under a Japanese, Chinese or Czech display language.** A sparkline point's label
  printed its day as `土 26 9`, `周六 26 9` or `so 26 9` — its words were English, its formats that
  language's, and the marks that make the digits a date were dropped. It is the language's own short
  date now, `9月26日(土)`, `9月26日周六`, `so 26. 9.`.
* **Two weekdays with one label under Brazilian Portuguese.** The two-letter weekday in front of a
  clock time read `se` for both Monday and Friday and `qu` for both Wednesday and Thursday; it is
  `seg.`, `sex.`, `qua.` and `qui.` now.
* **The page's language under a display language Token Pace did not translate.** With VS Code in
  such a language — French, say, with VS Code's French language pack, in 1.8 — the dashboard's
  markup claimed that language (`lang="fr"`) for its English words, and a screen reader could read
  them in a French voice. The page's `lang` is now the language of its words, region included (`pt-BR`,
  `zh-CN`, `zh-TW`), and it moves with the picker.
* **The calibration's figures in German.** With `tokenPace.calibration.show` on, the calibration line
  wrote its figures with a decimal point in every language (`1.2`); it takes the language's decimal
  mark now (`1,2` in German).
* **The keep-warm line and a session left behind.** The keep-warm line is no longer held back by
  another session of the same folder that was left behind — its newest line at least 2 hours old and
  older than the moment the terminal's `claude` started (a prompt that never got its reply, an
  interrupted reply, a window closed mid-turn). In 1.8 such a session held the line back for as long
  as its transcript was kept, up to seven days.

### Privacy

* **One more field of a Claude Code transcript is read**: the `timestamp` of a `user` line of a main
  transcript, matched on the raw line as the unescaped key `"timestamp":"…Z"` — the latest on the
  line; the line is never parsed for it. Kept: the newest such time, one number per main session, in
  the token snapshot for seven days, used only by the keep-warm line's check of the other sessions of
  a folder; never shown, logged or exported.
* **One setting is written for you**: `tokenPace.language`, in your user settings, when you choose a
  language in the dashboard — through VS Code's settings API, the way *Cycle Status Bar Windows*
  writes `tokenPace.windowSelect`; only on that click, only that key, never a workspace's settings.
  *Automatic* removes the key again. If VS Code cannot write your settings, a warning says so and
  nothing changes.
* **Token Pace reads its own translation file** for the language shown,
  `l10n/bundle.l10n.<language>.json` inside the extension's folder — a file it ships, with the
  translations of its own texts and nothing of yours —, at activation and when the setting changes;
  its name is built only from the list of shipped languages, never from the setting's text. Until
  1.8 VS Code read it and handed it over. The language switch reads nothing else: no transcript, no
  file of Claude Code or Codex, nothing over the network.

### Internal

* **Snapshot and export.** `STATE_VERSION` 8 and the export's `schema_version` 3
  (`EXPORT_SCHEMA_VERSION` 3) are unchanged; `AGENT_TABLES_REVISION` 9 → 10, for the time of a
  `user` line (Privacy, above). The first start of 1.9.0 rebuilds the agent tables once (revision
  10), so sessions already read have that time at once; nothing is counted again and the snapshot
  schema stays 8.
* **The day of an hour bucket** is kept per time zone and day boundary by comparing the two directly,
  where a key string of both was built for every bucket: on a synthetic store of 8 700 hour buckets a
  view-model build took a median 26 ms instead of 49 in Europe/Berlin and 26 instead of 31 in UTC,
  measured on the developer's machine — a measurement, not a promise; the figures are the same. A cost
  series asked for without pricing is priced through one shared empty options object.
* **The reset line** of the quota card and the Quick Pick takes `resets at` before a clock time, as
  the status bar does; the card, the Quick Pick and the markdown report hand it a countdown today, so
  nothing on screen changes.
* **The translations are held to one frame.** Every language is checked by the same thirteen rules —
  the keys, the parts, the placeholders, the marks, the code, the page's words, the tone, the tables,
  no English left, the registry, the English quotes, the freshness and the heat map's weekday words
  —, and every manifest translation has a freshness record, the first 16 hex digits of the SHA-256 of
  the English it was translated from, that names every language whose English changed since. Neither
  the records, the translation parts nor the translators' brief is packaged.
* **The dashboard harness** the pages are checked with feeds each page what the extension pushes —
  the view model without its host-only fields —, no longer the whole view model.
* The comments that described engines before Chromium 131 describe what VS Code 1.138 does; the
  built extension is the same.
* **The read contract** of `npm run check:privacy` gains one row, the time of a user line
  (`USER_LINE_TIME_RE`).

## 1.8.0 — 2026-09-25

**A prompt cache that says when it cools, and an opt-in way to keep it warm.** Claude Code keeps
the start of a conversation in Anthropic's prompt cache; once that cache has gone cold, the next
request writes the whole prefix again at the 1-hour write rate instead of reading it at a fraction
of the input price. From five minutes before a Claude Code session's one-hour prompt cache expires,
the Claude quota card now says so — `Session Tue 14:20 · 9d0eb37a · prompt cache cools in 4 m 10 s
(1 h TTL)` — and what a cold start would cost against a cache read. The figures are measured where
the status line describes the session and estimated from its transcript, marked `~`, where it does
not. An opt-in `cache` status-bar entry shows those last five minutes, and the Codex card says until
when OpenAI keeps a prompt prefix at least. Off by default and behind a consent of its own, Token
Pace can also type one fixed line into the VS Code terminal that runs a session, after a one-minute
countdown you can cancel, so that Claude Code sends a request before the cache expires. The
status-line bridge now keeps only the fields Token Pace reads, and its script lives in the
extension's storage, where an update no longer takes it away.

### Added

* **The cooling warning on the Claude card.** Only a one-hour prompt cache is watched — a
  five-minute one would be "cooling" right after every reply. From five minutes before its expiry
  the card lists the session after its windows, in the dim tone, in two lines: its state,
  `Session Tue 14:20 · 9d0eb37a · prompt cache cools in 4 m 10 s (1 h TTL)`, and what a cold start
  would cost, `A cold start after 14:52 re-writes 152.3K tokens at the 1 h write rate (2× input,
  ~$1.22) instead of reading them from the cache (0.05× input, ~$0.03).` After the expiry the lines
  say `cold since 14:52` and `The next request re-writes …` for another hour, then the session is no
  longer listed. At most three sessions, the most urgent first, then
  `2 more sessions with a cooling or cold prompt cache`. A session is named as the Agents tree names
  it. The factors are the price table's own — the model's 1-hour write rate and its cache-read rate,
  each divided by its input rate, with your `tokenPace.customPrices` and `tokenPace.pricing.multiplier`
  applied: 2× and 0.05× for Claude Opus 5.5, 2× and 0.025× for Claude Fable 5.1 and Mythos 5.1, 2× and
  0.1× for every other Claude model. The money appears only with `tokenPace.showCost`, always with
  `~`, as the dashboard's hypothetical API amount; a model without a price of its own — unknown, or
  priced only through the family fallback — keeps the words and loses factors and money. Nothing on
  the card blinks, and the phase is said in words, never by a colour. The markdown view lists every
  watched session, warm ones too, at most ten; the Quick Pick and the Claude quota item's tooltip
  carry the card's lines. *Copy Usage Summary*, the exports and *Copy Diagnostics* say nothing of
  it: a cooling cache is a moment, not a record.
* **The `cache` status-bar entry**, opt-in through `tokenPace.statusBar.show` and not in the
  default: `$(watch) cache 4m` while a watched one-hour cache is cooling — its last five minutes —,
  `$(watch) cache ~4m` when the expiry is estimated from the transcript, `45s` under a minute, `+1`
  for each further session cooling at the same time. Hidden while none is cooling, a cold cache
  included; no colour and no alarm; a screen reader hears
  `Prompt cache of Session Tue 14:20 · 9d0eb37a cools in 4 m 10 s`. Its tooltip names up to three
  cooling sessions with what a cold start would cost, then `and 1 more`. *Preview Status Bar States*
  shows two such entries.
* **The Codex line.** For 30 minutes after a Codex turn of GPT-5.6 or later, the Codex card ends
  with `Codex prompt cache · last request at 14:22 · OpenAI keeps a cached prompt prefix at least 30
  minutes after its last use for GPT-5.6 and later — ~until 14:52, perhaps longer.` It is a minimum
  OpenAI documents for its API, not an expiry: no countdown, no cooling, no cost, no status-bar
  entry and nothing per session. Earlier models get no line, and neither does a turn dated more than
  ten seconds ahead of the local clock.
* **The keep-warm line — opt-in, off by default.** With `tokenPace.cacheKeepWarm` switched on and
  its own consent given, when the status line reports that a session's one-hour prompt cache has
  three minutes or less left, a status-bar item of its own counts down 60 seconds —
  `$(watch) keep warm in 42 s · cancel`, shown whatever `statusBar.show` lists, with no colour and no
  alarm. When it ends and every check still holds, Token Pace types
  `Ignore this message. No action. No response.` into the VS Code terminal that runs the session and
  presses Enter, at about two minutes left, so that Claude Code itself sends a request with its own
  login; whether the cache entry then lives on is Anthropic's rule, which Token Pace does not
  measure. A click on the item, or *Token Pace: Cancel the Keep-Warm Line*, cancels the line and
  keep-warm for the rest of that session's idle phase; the setting stays as it is. The checks, all
  of them when the countdown starts and all again when it ends: the setting on, the consent given,
  the workspace trusted; a one-hour cache the status line measures — never the transcript's
  estimate; the session idle — its newest reply at least a minute old and finished, nothing of yours
  after it, no agent of it running, no permission request of the agent hook after it; exactly one
  terminal of this window running `claude` in the session's folder as VS Code's shell integration
  reports it, and running this session — the newest the folder began after that `claude` started
  —, while every other session of the folder is idle too; that terminal not the active one of the
  focused window since the session's newest reply, so the line goes only when you left the Claude
  terminal before its newest reply ended; at most three lines per idle phase, the last one answered;
  no Claude quota window at 90 % or more, or reached. The consent dialog names what is typed and
  when, the cost — every line is a real request that counts against your usage limits —, that a
  draft left in Claude Code's input line is sent with the line, that the Claude Code extension's own
  panel is out of reach, and the passage of section 3 of Anthropic's Consumer Terms on automated
  access, which this falls under. A Claude Code started before the setting was on, or before the
  window opened or was reloaded, is out of reach until it is started again. Answered lines are
  counted per local day in `keepwarm.json` in the extension's storage and shown on the Claude card
  and in the markdown view, `Keep-warm requests today: 2 · 64 tokens`; the card also notes, under
  the session, a countdown under way, a cooling session no terminal of this window runs, and a line
  that got no answer within two minutes, after which no further line goes in that idle phase.
  *Clear Stored Data…* lists `keepwarm.json` and the keep-warm consent. The setting has the
  application scope, so a workspace's `.vscode/settings.json` cannot switch it on.

### Changed

* **1.3.0's promise about the prompt cache is given up for the watch.** 1.3.0 said: "Without the
  bridge there is no line — nothing is estimated." Where the status line does not describe a
  session's newest request — it is not connected, or it last ran for another session —, the session's
  one-hour cache is now estimated from its transcript: the newest request that read or wrote the
  cache, plus one hour, and its size. Every figure of such a line carries `~`, and the line says
  *estimated from the transcript* in words. The status line's own prompt-cache line of 1.3 stays as
  it was, measured.
* **One line per session.** For a session the card lists as cooling or cold, its lines replace the
  status line's own prompt-cache line — on the card, in the tooltip and in the Quick Pick; the
  markdown view, which lists warm sessions too, prints that line only for a session it does not list.
* **Claude Opus 5.5 is priced.** $4 per million input tokens, $5 for a 5-minute cache write, $8 for a
  1-hour cache write, $0.20 for a cache hit and $20 for output, fast mode $8 in and $40 out — from
  Anthropic's pricing page as checked on 24 September 2026. Until now its usage was reported as
  unpriced, a lower bound with the model named; it is priced everywhere the page shows a cost, and
  its usage from the days before 24 September is priced from this row and marked `approximate`. The
  footnote names the row's own check day beside the table's — `Prices as of 2026-09-06; checked
  later: claude-opus-5-5 (2026-09-24).` —, and so does the Models table's `list as of` date. The opt-in
  family fallback now prices an Opus model the table does not know at Opus 5.5's rates, the newest
  priced Opus.
* **The status-line bridge's consent dialog** says what the script keeps — the fields Token Pace
  reads, never the session's name, its working directory or its transcript's path — and that the
  command runs the script's copy in the extension's storage, which an uninstall deletes: disconnect
  first.
* **The descriptions** of `tokenPace.statusBar.show` (the `cache` value) and of the workspace-trust
  capability (three opt-ins, all off in Restricted Mode), and the walkthrough, say all of this, in
  English and German.

### Fixed

* **The status-line bridge after an update.** The installed `statusLine.command` named the script
  inside the extension's versioned folder, which every update removes: the status line then started
  a script that was gone, and Token Pace still called the bridge installed. The command now names a
  copy in the extension's storage, `statusline-bridge.js`, which every activation replaces with the
  shipped script when the two differ. A command an install of 1.3 to 1.7 wrote is moved to the copy
  once, on the first activation of 1.8 in a trusted window — the write you consented to at install
  time, a backup of the original `settings.json` first, only the command string changed, and only
  while the entry still holds the command Token Pace recorded; the log says so. The state reads
  installed only while the script the command names exists, and connecting again over such a
  command moves it instead of chaining the old bridge as the previous status line.
* **The details panel of the Agents tree outside the side bar.** With the view dragged into the
  panel area, an open details box showed the side bar's colour. It paints no colour of its own now,
  and the guide lines stop a pixel above it and go on a pixel below it instead of passing behind it.
* **Thin subagents' bands in a forced-colours theme** (Windows High Contrast). A subagents' band of
  the chart's split under 4 px tall was filled whole by its ring and read as a main-session band; it
  is striped now, one pixel in the text colour in three.
* The status-bar page's table of item ids lacked the running agents' `tokenPace.agents`, missing
  since 1.6.0.

### Privacy

* **The status-line mirror keeps only what Token Pace reads.** Claude Code pipes its whole status
  JSON into the bridge's script — the session's AI-generated name, its working directory, its
  transcript's path, the workspace and the Claude Code version among it —, and 1.3 to 1.7 stored it
  so in `statusline-mirror.json`. The script now writes of it only the fields Token Pace reads — the
  rate limits, the plan, the context window, the cost's `total_cost_usd`, the model, the prompt cache
  and the session's id — and drops the rest before the file is written. The first activation of 1.8
  rewrites a mirror an older script wrote with only those fields, or deletes one it cannot read.
* **Two fields more of that mirror**: `session_id`, to tell one session's prompt cache from
  another's — letters, digits, `_` and `-`, at most 64 characters, shown only as its first eight —,
  and `prompt_cache.recache_tokens_if_cold`, the size a cold start would re-write. The readings are
  kept in memory only, one per session, at most 16, none older than two hours.
* **Nothing new is read from a transcript.** Of a main session's newest reply that used the prompt
  cache, its time, the kind of cache it wrote, its size and its model are kept — from what the token
  count reads of every reply anyway —, with its `stop_reason` (six values, any other as none) and
  whether the newest message line is the user's, told by the line's top-level `type` alone. Of the
  Codex rollouts, the time and model of the newest turn. All of it stays in the token snapshot, and
  none of it is exported or logged.
* **The keep-warm line** reads, only while it is switched on and allowed, what VS Code's shell
  integration reports of this window's terminals — a running command's command line with VS Code's
  confidence in it and its working directory, tested and kept by no one, and VS Code's name for the
  shell — never a terminal's name, its output or its environment, and nothing is read back from a
  terminal. It writes the one line and `keepwarm.json`: per day the number of answered lines and
  their tokens, never a session, a path, a time of day or a terminal. With the setting off, without
  the consent or in Restricted Mode no terminal is listened to.
* **Three opt-ins now**, each behind its own consent dialog and all three disabled in Restricted
  Mode: the shared quota cache file, the status-line bridge and the keep-warm line.

### Internal

* **Snapshot and export.** `STATE_VERSION` 8 and the export's `schema_version` 3
  (`EXPORT_SCHEMA_VERSION` 3) are unchanged; the export gains nothing and its `as_of` stays the
  table's day. `AGENT_TABLES_REVISION` 8 → 9: the first start after the update rebuilds the agent
  tables once from the last seven days' transcripts, counting nothing twice, so that a session quiet
  at the update has its prompt-cache estimate at once and not only with its next reply.
* **What the page is sent.** While the provider switch shows Codex, no Agents or Context fragment is
  pushed that the page would drop (on the harness's large run a minute of a running agent sent 441 KB
  of them; now none); the whole-page push leaves out the second copy of the budgets the status bar
  and the alerts read (1.6 KB less with three budgets); and the quota push leaves out the watch
  list's warm entries, which only the markdown view prints.
* **Lookups kept.** A view-model build looks up the calendar parts of an instant, a model's normal
  name and its price on a day once per key instead of per bucket: on a synthetic store of 8 700 hour
  buckets a median 36 ms instead of 53 in UTC and 55 instead of 73 in Europe/Berlin — a measurement,
  not a promise; the figures are the same.
* Opening a folded section of the dashboard runs every fit again — one listener instead of two.
* **The read contract** of `npm run check:privacy` covers the status-line mirror (13 rows, the
  narrowing at activation among them), a transcript's user line, and the keep-warm host's reads of
  VS Code's shell integration and of `keepwarm.json`; the bridge's bundle is held to `child_process`,
  `fs` and `path`, like the agent hook's to `fs` and `path`.

## 1.7.0 — 2026-09-24

**One provider at a time, a quieter agent tree, and three fixes from a Windows machine.** A switch
at the very top of the dashboard — `Claude Code · Codex · All` — shows the whole page for one
provider: its quota card, its tokens, its chart, its models, its budgets; `All` is the page as it
was. The Agents section lists the sessions that are active now and puts every other one into a
single closed row, `Earlier sessions (12)`; an agent's name says its state in colour as well —
green done, yellow unknown, red failed, blue running —, and guide lines connect every child to its
parent. When Token Pace's own quota fetch fails — a `429` and its backoff — the old figure no longer
stands there without a word: the card, the tooltip and a stale status-bar entry say when the last
attempt failed, why, and when the next one is. On Windows the quota fetch now names the Claude Code
version in use, an npm install included.

### Added

* **The provider switch.** Three buttons at the very top of the dashboard, above everything else —
  `Claude Code`, `Codex`, `All` (German „Alle") —, one of them pressed. Under one provider the page
  shows only that provider's quota card, token totals, chart, models, tools, projects, sessions,
  reset history and data quality, and of the budgets the `total` ones and that provider's own, each
  with the figures `All` shows; a footnote says so. `All` is the page as it always was. A change of
  provider clears the model chips. The choice is remembered with the rest of the view state, the
  button you pressed keeps the keyboard focus, and the switch is a labelled group of toggle buttons,
  each at least 24 × 24 px, on one line down to the narrowest sidebar.
* **Earlier sessions in one closed row.** The roots of the Agents tree are the sessions active now —
  their own transcript wrote within the last ten minutes, or one of their agents runs —, the most
  recent first; every other session of the last seven days sits in one row after them,
  `Earlier sessions (12)`, closed until you open it, its second line the tallies of the sessions it
  holds added up. It has no state, no glyph and no details: a click, `Enter` or `Space` opens and
  closes it, and it stays as you left it. A session moves out as soon as it is active again and back
  in once it is idle, so a running agent is never inside it and the running list is the same as
  before. At most 20 active and 20 earlier sessions are listed, the rest counted under the tree. The
  markdown report prints the group as one list item with its sessions one level in, and the Quick
  Pick's summary counts them too.
* **State colours on the rows.** The name of an agent, a launch, a run and a run's collector is in
  the colour of its state — green done, yellow unknown, red failed, blue running —, and so are those
  parts of every tally (`3 ✓` green, `1 ✕` red). Each colour is the theme's own, mixed with the text
  colour so that it reads as text: at least 4.5:1 on Dark Modern, Light Modern, 2026 Dark and 2026
  Light. The colour is the third sign beside the glyph and the words, never the only one; a stopped
  or superseded agent, a session, the row of earlier sessions and the row whose details are open keep
  the text colour, and a forced-colours theme puts its own text colour on all of them.
* **Guide lines in the tree.** A line runs down from every opened node past its children, with a stub
  into each one, the last one ending at its stub — in the colour of the explorer's indent guides,
  behind the rows and behind an open details panel, decoration only; in a forced-colours theme in the
  text colour.
* **The failed attempt beside a stale reading.** When a fetch of Token Pace's own fails after the
  reading on screen and the cause passes by itself — a `429` and its backoff, a server error, a
  network error —, the older figure stays and one sentence says what happened:
  `Last attempt at 14:20 failed: HTTP 429 — backing off before the next attempt · next attempt in 1h12m`.
  It stands directly under the header of the dashboard's quota card, in the tooltip, in the markdown
  view, the Quick Pick and *Copy Usage Summary*; once the reading is stale, the status-bar entry adds
  ` · $(clock) retry 1h12m` after its age, in the grey of a stale reading and never as an alarm. A
  next attempt whose time has passed reads `due`, and `waiting for focus` while
  `tokenPace.pollOnlyWhenFocused` holds it back in a window that has been in the background for more
  than ten minutes (the log says so once per hold). A permanent cause — missing or rejected
  credentials, a `403`, no `codex` executable — is not said beside a reading; it shows, as before,
  where no reading is left. The sentence survives a restart during the backoff.

### Changed

* **The provider chips became the switch.** The filter bar keeps its `Range` and `Models` rows; the
  providers are picked above the page. Unlike the chips, the switch also reaches the quota cards, the
  Tokens section, the budgets, the reset history and the data quality.
* **The Agents and Context sections are left out while the switch shows Codex** — no heading, no
  fold, no gear — and come back in their place under `Claude Code` or `All`.
* **The markdown view, the Quick Pick and *Copy Usage Summary* follow the switch**: the markdown's
  range line and the summary's heading end `· Codex only`, the Quick Pick's first line starts with
  the provider, and none of them prints an Agents or Context part under Codex. The status bar, its
  tooltips, the `budget` and `agents` entries, the alerts, the CSV and JSON exports and *Copy
  Diagnostics* follow no view: they show every provider their settings name.
* **Copy Diagnostics** says `next attempt` where it said `backoff until` — it prints the next attempt
  our own fetch wants, the end of a backoff included — and names the kind and the time of the last
  failed attempt per provider, never its words.
* **Where the user agent's version comes from on Windows.** `claude --version` is started only from a
  `claude.exe` in a directory of the `PATH`, by its full path and without a shell. Where there is
  none — an npm install puts only the shim `claude.cmd` there, which is never started — the version
  is the one the newest Claude Code session on the machine wrote into its transcript, and only where
  neither is known a fixed one. The log names the source once, and again when it changes;
  `tokenPace.userAgent: honest` sends none of it.
* **The descriptions** of `tokenPace.userAgent`, `tokenPace.pollOnlyWhenFocused`,
  `tokenPace.staleAfterMinutes` and of the `agents` and `context` sections, and the walkthrough, say
  all of this, in English and German.
* **Snapshot and export stay as they were.** `STATE_VERSION` 8, `AGENT_TABLES_REVISION` 8 and the
  export's `schema_version` 3 (`EXPORT_SCHEMA_VERSION` 3) are the values 1.6.0 wrote, unchanged: the
  update replays nothing and re-reads nothing.
* For contributors: a view-model build copies the token buckets once and hands that one copy to every
  table — one copy instead of 25, the same figures; the compaction row's words are three whole
  templates instead of the bare words `auto` and `manual`, so no other `auto` can take their
  translation; the extension test's fake host unsubscribes a disposed activation, each test waits for
  its own activation's cold start, and the extension drops a cold scan's answer that arrives after its
  window has gone; the Windows version probe has its edges injected, so its tests run on every
  platform.

### Fixed

* **`retry reset due`.** A retry whose time had passed read `retry reset due` (German „neuer Versuch
  in Reset fällig"); it now reads `retry due`, and `reset due` is a reset's word only.
* **The Claude Code version on Windows with an npm install.** Without a shell the npm shim
  `claude.cmd` cannot be started, so the quota fetch named a fixed Claude Code version rather than
  the one installed; it now names the one in use (above).
* **A stray space for screen readers.** The `⚠` of a lower bound on an agent's row was an image with a
  name of its own, and Chrome read the figures as `12.3K lower bound , since 11:59`; the mark is now
  hidden from screen readers and its words stand in the line: `12.3K lower bound, since 11:59`.
* **The chart's bands by model in a forced-colours theme** (Windows High Contrast) were all painted in
  the page colour. They are drawn as patterns in the theme's two colours — the largest model of a
  provider solid, then stripes, cross-hatch and lines, dots for `other` —, each ringed by the page
  colour; a band drawn under 4 px tall keeps its pattern without the ring, which would cover it whole,
  the dots of `other` in its middle.
* **A next attempt nothing waits for is no longer called due.** While a fresh reading from the status
  line or a cache file answers the fetch, the markdown view's `next refresh` said `reset due`; it now
  names when that reading turns older than the interval, and a background window showing such a
  reading says neither `due` nor `waiting for focus`.
* **A `$(…)` inside a Codex error or plan name** could print as an icon in the Quick Pick; it prints as
  text.

### Privacy

* Nothing new is read from any Claude Code or Codex file, and the read contract is unchanged. Three
  uses are new. The `version` the agent tree already read of a counted reply — the newest main
  session's, never an agent's — becomes the second source of the `claude-code/<version>` user agent,
  and only for the one consent-gated quota fetch in `quotaSource: poll` with `tokenPace.userAgent:
  claudeCode`. On Windows each `PATH` directory is checked for a `claude.exe` by its existence alone —
  nothing is read from it — and that file is started without a shell; a `.cmd`, `.bat` or `.ps1` never
  is. And the extension's own `quota.json` keeps the last failed attempt per provider — its time, its
  kind and the fetch's own words, never a credential, a header or an exception's text —, cleared by the
  next successful fetch, by *Clear Stored Data…* and with the file.

## 1.6.0 — 2026-09-24

**Your Claude Code agents, in the dashboard.** A new Agents section shows the sessions of the last
seven days as a tree of their workflow runs and agents, with the agents running right now listed
first. Every session and run says what its agents came to — started, done, failed, retried,
stopped, still running — and every state says whether somebody recorded it or it was inferred.
Failures, stops, replaced attempts and requests the API rejected are told apart; a large run stays
readable, fifty agents at a time; the tree works with the keyboard and a screen reader. A 7-day
block shows where the agent tokens went, the quota cards say how much of each Claude window came
from subagents, the chart can split every day by main session and subagent, and the Quick Pick,
the markdown report and the exports carry the agents too. Two opt-ins join: the running agents in
the status bar, and an agent hook you install into Claude Code yourself that marks an agent waiting
for your approval. Everything the section reads is named field by field; nothing of a prompt, a
description or a result is read.

1.5.0 and 1.5.1 were committed but never published; their changes ship here.

### Added

* **Agents — the Claude Code sessions of the last seven days as a tree.** A new dashboard section,
  `agents`, directly below the quota cards and on by default, shows every session, the workflow
  runs inside it, the agents it spawned and the agents those spawned in turn, the most recent
  session first — at most 20 sessions, the rest counted under the tree. Each node has its state,
  its usage (the tables' definition, and a part of their totals rather than an addition to them)
  and its duration. The tree starts closed: only the sessions show until you open one, and what
  you open stays open across pushes, reloads and restarts. Claude Code only — Codex writes no agent
  identity, and the section says nothing about it.
* **Running now, first thing in the section.** A list names every agent and every launch that is
  running at this moment, the longest-running first — with a live `running for …` clock, its
  usage and where it sits — so none has to be looked for in the tree. At most 20 rows, the rest
  counted (`and 3 more`); a parent that runs only because its child does says `waits for a child
  agent`, and an agent that has written nothing for three minutes or more says so —
  `silent for 4 min`.
* **A tally on every session and run.** `427 started · 390 ✓ · 15 ✕ · 10 ↻ · ~11 ● · ~1 ?` —
  every agent below counted once, in exactly one part: done, failed, retried (every attempt a
  workflow journal started again), stopped, and the inferred running and unknown, marked `~`. A
  closed session already tells a run that went well from one that did not.
* **States that say what they rest on.** Done, failed and stopped are what somebody recorded: the
  parent's tool result or task notification, the workflow run's journal, the task notification of
  the `Workflow` call that launched a run, or Claude Code's own record of the run. Running and
  unknown — and a session's active and idle — are inferred from when a transcript last changed,
  and say so. A stop Claude Code records (`killed`, `cancelled`, `stopped`) is its own state, `■`,
  not a failure; an attempt the journal started again is dimmed and counted as retried; a run is
  decided by its members, so one failure among completed agents does not fail it. Every state
  opens its details with the sentence it was derived from, word for word.
* **Why an agent ended.** When the API rejected an agent's last request, its details say so with
  the limit or the error and the HTTP status — `rejected at 14:20 — 5-hour limit (HTTP 429)` — and
  a run and a session count their agents that ended so, by reason. The agents of a run that never
  wrote a reply that could be counted are one row, `263 agent(s) without a counted reply`, with
  `–` for its figures, rather than hundreds of empty ones.
* **Details under the row you clicked.** A click, or `Enter`, opens a node's details right under
  its row: a one-line summary, the token mix as a bar and in words, its rank in its run, the
  context at the end, what it used per minute, the effort its replies were written at, its ID with
  a *Copy ID* button (and the command *Token Pace: Copy Agent ID*), its tool errors, why the cache
  missed, its compactions, the Claude Code version and the permission mode, and Claude Code's own
  report of a synchronous agent — never added to a total. A run adds how many of its agents ran at
  once, how often it was resumed and the seven fields of Claude Code's run record; a session shows
  its own transcript's usage beside its agents' of the last seven days, never added, and its span
  in days and hours.
* **Large runs readable.** Every row is two lines — the name, then the figures — and a session or
  a run is named by when it started (`Workflow run Tue 00:19 · cfe7718d`). Children come in time
  order, the newest first; an opened node shows fifty of them at a time, with a line for the next
  fifty (`50 more · 377 not shown`), up to ten steps. Only what is open is sent to the page: a
  session with a run of 427 agents weighs 1.8 KB closed. Where a sidebar is narrow, the model gives
  way before the agent's type, and a run never loses the time it is named by. A usage that is a
  lower bound carries `⚠` on the row, its reason in the title — `⚠ lower bound — 2 of 41 replies
  unfinished`.
* **A tree to the keyboard and a screen reader.** One stop of the `Tab` key, the arrow keys,
  `Home`, `End`, `Enter`, `Space` and `Escape` as in any tree; every row named in words — its state
  as recorded or derived, its tally — and clocks that stand still for a screen reader. Targets of at
  least 24 × 24 px, and the system's colours in a forced-colours theme.
* **Where the agent tokens went.** The running list's `Last 7 days` button opens a block of the
  agent tokens of the seven days by type and model — how many agents, their usage, its share, the
  median per agent and, with costs on, an estimated `~Cost` — and the five largest agents, whose
  rows open their details.
* **The subagents' share of each Claude window.** Under each Claude window's bar a dim line says
  how much of what this machine counted over that window came from subagents —
  `Subagents 4.7M of 5.5M counted here (86 %)` —, a share of tokens and never of the quota; a model
  window counts only its models. The data-quality section sets the agent records against the
  subagent hour buckets of the same seven days.
* **Running agents in the status bar, opt-in.** `agents` in `tokenPace.statusBar.show` shows
  `~3 running` while agents run and nothing while none does — no colour, no alarm, no word when an
  agent finishes; its tooltip names five of them.
* **The agents in the Quick Pick, the exports and the chart.** The Quick Pick has an `Agents` group
  after the quota: the first five running agents and the sessions' tallies added up. The JSON
  export gains `agents[]` (`schema_version` 3) and the CSV export a third file, `….agents.csv`:
  ids, type, model, effort, state, counts and times of each agent, never a path; both save dialogs
  say so before anything is written. The chart's `subagents` chip splits every column into each
  provider's main sessions and its subagents.
* **The agent hook, opt-in.** *Token Pace: Set Up the Agent Hook…* copies a small script into the
  extension's storage and shows the snippet for `~/.claude/settings.json` — installed by you,
  removed by you; Token Pace never writes into `~/.claude`. With the hook installed, an agent
  waiting for your approval or input says so on its row: `waiting for approval`. It needs Node.js
  on the PATH, and in Claude Code's auto mode no permission dialog is shown, so no wait is
  reported. The keys it reads were checked against Claude Code 2.1.281.
* **The markdown report prints the agents too:** the running list, the 7-day block while it is
  open, and the tree with every node open — fifty children a node, at most 2000 nodes, a line for
  the rest — and the open node's details as a table.

### Changed

* **The default section order gains `agents` after `quota`.** A `tokenPace.dashboard.sections`
  you have set yourself is left exactly as it is, so there the section appears once you add
  `agents` to it. The range, provider and model chips do not apply to it — it is always the last
  seven days — so the filter bar stays below it.
* **Live while agents run, and cheap.** The Agents section is pushed at most every two seconds and
  its clocks tick in the page; an unchanged tree is not sent again. The agent directories of the
  active sessions are listed every five seconds while an agent runs or a session is active, so a
  new workflow run is found within seconds on every platform. A read that changed only the agents
  rebuilds only the Agents section and the status bar; while agents write, the other sections
  follow at most every five seconds, and the state is saved every ten seconds instead of five.
* **The snapshot is schema version 8** (`STATE_VERSION` 8), and the agent tables are at revision 8
  (`AGENT_TABLES_REVISION` 8). Versions 5, 6 and 7 are read forward, so the update forces no cold
  re-read: the first start after the upgrade replays the agent tables once from the Claude
  transcripts and workflow journals of the last seven days, each read only as far as its tokens
  were already counted — no token is counted twice and no total moves.
* **Clear Stored Data…** lists the agent hook's mirror, `agent-hook.jsonl`, among what it can
  delete; the hook's script stays while the hook is installed and goes with the extension's
  storage on uninstall.
* **German:** „Tool-Aufrufe" replaces „Werkzeugaufrufe", and the settings say „Token" as the
  interface does; the German setting descriptions no longer quote English interface texts.
* For contributors: the extension test probes the timers directly at shutdown, and the wait for
  the rebuilt tree after an upgrade is capped by the rebuild interval rather than a literal.

### Fixed

* **The token history no longer multiplies when the disk comes up under another number.** A
  file's identity was its device and inode number. The device number names the block device,
  not the file system, and a disk that enumerates as `sda3` on one boot and `sdb3` on the next
  gave every file a new one: every transcript was then read again from the start into the
  buckets that already held it, and the figures of the days before grew with every such boot. A
  file is now the same file as long as its inode is and it has not shrunk. The history that is
  already stored is not repaired by itself: if older days look too high, run **Re-read Token
  History** once.
* **The agents of a workflow run were filed one level off.** A transcript under
  `subagents/workflows/<run>/` was read as if the run's directory were the session: with
  attribution on, its record named `workflows` as its parent session — the `parent` of
  `sessions[]` in the JSON export — and, for a line without a working directory, `subagents` as
  its project. The placement now walks up to the nearest `subagents` directory. Records made
  before the update keep their old placement until *Re-read Token History*.
* **A duration no longer reads `19 min 60 s`.** It is rounded to the unit it prints and only then
  split — the models table's turn lengths and the sessions table included.
* **The Records card no longer overflows a 260 px sidebar.** The rule that keeps a provider's name
  in a quota card from breaking applied to every card row; it now applies to the quota cards only.
* **A live update no longer re-renders the whole page when a section that is not on it changes**,
  so scroll positions stay where they were.
* **A pressed chip looks pressed in a forced-colours theme** (Windows High Contrast): every pressed
  chip of the page — a range, a provider, a model, the custom dates, the cache switch, the cost
  line, the heatmap's metric, the hours' zone — wears the highlight colours.
* **Nothing acts after the window has closed.** A dialog answered after its window went away is
  recorded but acts on nothing; a quota fetch that returns after shutdown writes nothing; the
  cold-scan worker is stopped at shutdown; nothing is drawn or saved after it.
* In the Agents section as the unpublished 1.5 builds had it: a failed workflow agent no longer
  shows as running for ten minutes; a stop is no longer a failure and a replaced agent no longer an
  unknown `?`; a run is no longer failed by one failure among completed agents; the agents a run's
  journal started without a transcript are counted (a run of 427 no longer reads 164); an agent
  that writes on after its recorded end is running again; a session's own usage is no longer shown
  as if it were its agents'; the lower bound names its real cause — a reply cut off at a tool call,
  a third of the agents, not almost all — and sits on the rows; short ids no longer collide; the
  page no longer receives the whole tree (78 KB for one large run); a new workflow run is found in
  seconds, not a minute; "Parent's report" is *Report from Claude Code* and says which figure it is.

### Privacy

* **Every field the Agents section reads is named** in the documentation's privacy and agents
  pages, and `npm run check:privacy` holds every reader to a read contract: a reader that takes a
  field the contract does not list, or no longer takes one it lists, fails the build.
* Read: an agent's type, model, depth and ids from its identity sidecar; the start, the result and
  the step of each workflow journal line (the step's key is only compared, never kept); a launch's
  type, model alias and background flag; the result's agent or run id, status and Claude Code's
  three totals; a notification's id and status; an agent's effort, its last tool's name, its tool
  errors (counted on the raw line), its cache-miss reasons, the Claude Code version, the permission
  mode (matched on the raw line), its compactions; a rejected request's HTTP status, error kind and
  limit; seven top-level fields of a run record, picked from its bytes without decoding the rest.
  Never a prompt, a description, a summary, a result, a script, an error's text or a path.
* **The agent hook** reads four keys of a hook call and writes six fields per line into the
  extension's own storage; its bundle may load Node's `fs` and `path` and nothing else, which
  `npm run check:privacy` enforces. Nothing of it enters the snapshot, an export, the diagnostics
  or the log.
* **The exports carry the agents' ids, names and counts** — announced in both save dialogs — and
  never a path, a journal key, a rejected request, a last tool's name or a compaction. The
  diagnostics report carries none of the agent tables.
* **Leak tests.** For every field read, a test puts synthetic text under the keys beside it and
  checks that none of it reaches the outputs that field could reach — the snapshot, the
  dashboard's view, the markdown report, the exports, the log, the diagnostics report. Before the
  release a synthetic world with prompts, descriptions, results, summaries, scripts, error texts
  and account ids under every neighbouring key was run through as well, and reached none of the
  outputs.

## 1.4.0 — 2026-09-07

### Changed

* **The shade model style is legible at every band height.** Measured in a real browser at 4, 8
  and 16 px: the old lightness ramp, with its 1 px outline on the faint ranks, collapsed to a
  colour distance under 1 between neighbouring models at 8 px and ran backwards at 4 px, where
  the outline was half the band. The ramp is now six even steps chosen from those measurements
  (no neighbour closer than a distance of about 10, the faintest band still clearly off the
  page, both providers still apart), with no outline. The pattern and combined styles are
  unchanged.
* **A reached limit is red in the verdict chip too.** A window the provider reports as
  limit-reached wore the alarm colour on its bar but a dim chip whenever the pace happened to be
  fine; chip and bar now agree.
* **The tolerance band is a whole number** in the settings editor (`tokenPace.pace.tolerancePoints`
  offers 0–20 in steps of 1); the verdict rounds a hand-written decimal the way the card rounds
  its figure, so `2.5` is a band of 3.

### Fixed

* A payload without a worded reset line — one from an older build — reads a clock time as
  "resets at 14:20" and a countdown as "resets 3h20m" instead of forcing the countdown wording
  on both.
* **Why a sparkline can start over.** A sign-in with a different Claude account on 6 September
  showed that the quota history keeps one stream per account identity and never mixes two: the
  sparklines then show only the new account's readings. That rule is now pinned by a test at
  the manager level; the behaviour is unchanged and correct.

## 1.3.2 — 2026-09-07

### Security

* **The last four CodeQL findings are closed in code.** The dashboard's section renderer is
  chosen by comparing the section key with each literal instead of looking a function up by
  name; the page nonce is sixteen random bytes as hex, with no modulo that could bias it; and
  the transcript tail opens a file before it asks anything about it — identity, size and
  modification time all come from the handle it reads, so nothing can change between a check
  and the read it guards. An unchanged file now costs an open and a stat instead of a stat
  alone, a few milliseconds per sweep over a thousand finished transcripts.

### Changed

* The release workflow builds its GitHub release with `softprops/action-gh-release` v3
  (Node 24 runtime, same inputs); the dependency review uses v5 of its action.

## 1.3.1 — 2026-09-06

### Security

* **Every value from a payload is escaped before it becomes markup.** CodeQL flagged the
  dashboard's page build (`innerHTML` from a posted view model). An audit of every path found
  no exploitable field, but about twenty interpolations bypassed the escaper — numbers, level
  and class names, translated words, `data-*` attributes; all of them now go through it, the
  translated strings are escaped once where the page is built, and a section key or part key
  that is not one of ours is dropped instead of looked up on a prototype. The page's script
  constants are hardened against an early `</script>`, the CSP forbids `base-uri` and
  `form-action`, and the nonce comes from the platform's cryptographic generator.
* **The webview takes messages of its own origin only** — measured in a real VS Code window —
  and acknowledges every rendered page; the smoke test waits for that acknowledgement, so a
  rule that shut the host out could not ship.
* **The status-bar tooltip keeps borrowed strings in code spans.** Window labels, model names
  and a provider's error text are printed inside a code span with backticks removed, the way
  the plan name already was, so a hostile label cannot rewrite the tooltip's markdown.
* **Markdown cells escape the backslash before the pipe**, so a value like `a\|b` no longer
  splits a table column in the report or the export. The transcript tail reads up to the size
  of the file it opened, not the size it measured a moment earlier. The test files are no
  longer scanned by CodeQL: their fixtures stat-then-write and assert on literal URLs on
  purpose.

### Changed

* **The price table is checked as of 2026-09-06.** Both pricing pages were read again in full.
  New rows: GPT-6 Astra ($10 in, $1 cached, $50 out per million; fast mode at exactly twice
  that, so fast turns are priced rather than left unpriced), GPT-5.4 Pro, GPT-5.2 Pro and
  Claude Opus 4.5. Corrections: fast mode now belongs to Claude Opus 5 and Opus 4.8 at $10 / $50,
  Opus 4.6 runs fast requests at its standard rates and Opus 4.7 refuses them (the table used to
  give Opus 4.6 alone a six-times fast rate); Claude Mythos 5.1 shares the $0.25 cache-read rate
  of Fable 5.1. GPT-6 Astra's long-context surcharge above 272K input tokens is not applied —
  a bucket does not know a request's context size — so such turns are priced at the short-context
  rate, a lower bound as everywhere else in the cost column.

## 1.3.0 — 2026-09-06

### Added

* **Every quota card explains its colour.** Hovering a window on a quota card — or reaching it
  with the keyboard — opens the same kind of panel the key figures have: how much of the window
  is used and how much of its time has passed, the resulting distance from pace, the rule that
  painted the card ("Yellow as soon as the reading is ahead of pace; green at or behind"), and,
  where they apply, the measuring phase with its end time, exhaustion, a window without a reset
  clock, or a stale reading with its age. The markdown report prints the same line under each
  window and the Quick Pick shows it as the item detail.
* **The sparkline answers the mouse.** Moving over a quota sparkline marks the nearest reading
  and names it — day, time and percent, plus "reset" where a cycle ended; the sparkline can be
  focused and stepped through with the arrow keys, Escape hides the label. The label is built in
  the view model with the configured time zone and hour cycle.
* **Prompt-cache state on the Claude card.** When the status-line bridge is connected, the
  Claude card ends with the prompt cache's state: warm with its expiry countdown and TTL class,
  cold, or expired at the time of the last reading, with the hit ratio where the payload carries
  one. The same line appears in the markdown report, the Quick Pick and the status-bar tooltip.
  Without the bridge there is no line — nothing is estimated.
* **A smoke test in a real VS Code.** `npm run test:e2e` downloads VS Code into `.vscode-test/`,
  starts it with an isolated profile and an empty home, and checks that the extension activates,
  every contributed command is registered, the status-bar preview renders, a settings change
  reaches the status bar without a reload, and the dashboard command opens the dashboard. A
  separate workflow runs it on every push. `activate()` now returns a small API
  (`version`, `statusBar()`) for this test.
* **A reached limit is red and says so.** A window the provider reports as limit-reached is
  painted red on the dashboard as it already was in the status bar, and its explanation states
  the limit first instead of quoting a pace rule that did not decide the colour. A window whose
  stated reset has passed is no longer judged in colour at all: its chip loses the pace class
  and the "▲", matching its neutral bar and its "Why grey" explanation.
* **The privacy check reads the translations too.** `npm run check:privacy` now scans the
  German bundle, its parts and the manifest strings for http(s) literals, not only the three
  shipped bundles.
* **The CI names the failing tests.** When the test step fails, the job summary lists every
  `not ok` line with its diagnostic block, so a red run can be read without opening the log.
  Dependabot watches npm and the workflow actions weekly.

* **Token Pace speaks German.** When VS Code's display language is German, the dashboard, the
  status bar and its tooltip, the Quick Pick, the markdown report, the dialogs and the
  notifications are German too — 789 strings, with numbers and dates formatted for the
  language. English stays the source; the German lives in `l10n/` and ships in the package.
  Debug log lines, the diagnostics copy and CSV/JSON headers stay English on purpose, because
  they are pasted into issues.

### Changed

* **The store page is short again.** The README — which is the overview on the Marketplace and
  on Open VSX — now says what the extension is, shows the three pictures, lists what you see,
  how to install it and what it does with your data, and links to the documentation. Every
  chapter moved, word for word, to a page under `docs/`: where the numbers come from, the status
  bar, the dashboard, quota sources, cost, counting, history, budgets and alerts, sessions,
  export, troubleshooting, privacy, Windows and remote development, settings, commands and
  building. The pages ship in the package, so the links also work in the Extensions view; a new
  `docs/release.md` records the release recipe, the two store secrets and the publisher
  verification.
* **Under the hood: the dashboard script is a TypeScript module.** The webview's script used
  to be a template string inside the renderer, invisible to the type checker; it is now
  `src/webview/main.ts`, checked against the DOM types, built by esbuild and inlined at build
  time. The rendered page is unchanged.

* **Ahead of pace is yellow at once.** The tolerance band that kept a card green while it was up
  to five points ahead of pace is gone: `tokenPace.pace.tolerancePoints` now defaults to 0 and
  applies with every sensitivity, so a window that says "1 % ahead of pace" is yellow and one
  that says "0 % ahead" never is. The sensitivity presets keep only the minimum elapsed share
  before a verdict (relaxed 5 %, normal 3 %, strict 1 %); the measuring phase ends early once
  usage passes 10 %. With graded levels the amber step starts at 15 points ahead.
* **Absolute reset times read "resets at 15:30".** With `tokenPace.resetFormat` set to
  `absolute` or `both`, the countdown word gives way to "resets at" (German "Reset um"); the
  relative form stays "resets 3h44m" in English and becomes "Reset in 3h44m" in German.
* **The store tokens reach only the publish steps.** The release workflow no longer puts
  `VSCE_PAT` and `OVSX_PAT` into the environment of every step; `npm ci`, the tests and the
  packaging run without them.
* **The reset stroke is vertical.** Where a cycle ends, the neutral stroke drops straight down —
  at the announced reset time when it lies between two readings, otherwise at the first reading
  of the new cycle; the line holds the old value until then and continues from the new reading's
  value, never from an invented zero. A reading at which the value rose is an ordinary segment.

### Fixed

* **A Codex window that ends under five points now closes its cycle.** A pinned window whose
  reset time then rides along with the clock again was invisible to the reset rule when the fall
  was small; the rule now recognises a reset that passed between two readings, so the reset
  history, the thinning of repeats, the forecast split and the sparkline agree.
* **A fractional tolerance band** (`tokenPace.pace.tolerancePoints` 2.5, say) flipped the colour
  between two printed figures; the verdict now rounds the way the views print, so the colour
  changes exactly where the figure does.
* **The prompt-cache line names the age of its reading** and marks one older than
  `tokenPace.staleAfterMinutes`, in the card, the Quick Pick, the markdown report and the
  tooltip.
* **The model table's hit-rate sort** read a number back out of its own formatted cell; it
  sorts by the share the cell was formatted from, which also keeps it right in German.
* **A backtick in the plan name** no longer ends the code span in the status-bar tooltip:
  `tokenPace.planName` is read without backticks, control characters and line breaks.
* **Windows test runs.** The suite failed on Windows since 1.2.1 on two counts that the Linux and
  macOS runners could not show: fixtures checked out with CRLF line endings (a `.gitattributes`
  now pins LF) and a time formatter that printed a narrow no-break space before "AM" on some ICU
  builds (it prints an ordinary space everywhere now).

## 1.2.3 — 2026-09-05

### Changed

* **The store page shows 1.2.2.** The README pictures — and with them the Marketplace and Open
  VSX overview — are retaken from the current build: the dashboard picture shows the quota
  cards with their sparklines, the folded Tokens section, the filter block, the summary, the key
  figures and the chart by model with its cost line; a second picture shows the Tokens section
  with the running-window rows and the cache switch; the status-bar picture is retaken. The
  walkthrough's section table and its dashboard step name the sections of 1.2.2 — no Forecast
  section, no sustainable-rate line, the Tokens section and the gears where they are now.

## 1.2.2 — 2026-09-05

### Added

* **Every key figure explains itself.** Hovering a card in the *Key figures* row — or reaching
  it with the keyboard — opens a small panel that says what the figure counts, how it is
  computed, the period with its dates, what the delta is compared with (the previous period, or
  yesterday, with that value), the split between Claude Code and Codex, whether it is measured,
  derived or estimated, and what the sparkline spans. The words come from the view model, so the
  markdown report lists the same explanations under its table and the Quick Pick shows them as
  the item detail. The panel never widens the page: on the right half of the grid it hangs from
  the card's right edge.
* **Two window rows in the totals table.** `Current 5 h window` and `Current 7 d window` lead
  the fixed rows, per provider, and cover exactly the window the provider reports a reset for —
  so they can be read against the quota card above. Where no such window is reported the row is
  a trailing `Last 5 h` / `Last 7 d` span and says so. Both are summed from hour buckets: once
  the oldest hours of the span are rolled up into day totals, every figure in the row carries
  `≈`, and the span itself is the tooltip of the row label.
* **A cache switch over the composition bars.** `cache: shown | hidden` sits directly above the
  bars; hidden drops cache read and both cache writes from bar and legend, the remaining shares
  are shares of what is drawn, and a caption under the bar names the tokens left out — the bar
  never pretends the cache did not exist. Each slice's tooltip carries its tokens and its share.
  The choice is remembered with the rest of the panel state.
* **A gear in every section header.** It opens the settings editor filtered to the settings that
  section is made of — the quota gear to the quota sources, the poll interval and the pace
  settings, the models gear to the row cap and the price table, and so on; every list ends with
  the section list itself, so a section can be hidden from where it stands. Enter and Space on
  the gear do the same without folding the section.
* **`tokenPace.chart.modelStyle`** — how the daily chart tells the models of one provider
  apart: `pattern` (default: solid, stripes, cross-hatch, lines, dots), `shade` (lighter and
  darker steps of the provider's hue) or `both`. A change redraws the chart at once.

### Changed

* **The daily chart is always stacked by model, and the provider stays readable.** The
  *by provider / by model* selector is gone; every band wears its provider's hue — Claude blue,
  Codex purple — and the five largest models of each provider get a rank drawn as a pattern or a
  shade (see the new setting), with the rest folded into one `other` band per provider. The
  legend is grouped by provider and its swatches carry the same fill as the bands; a band's
  tooltip names the model, the provider, the value, its share of the column and the provider's
  total for that column. A stored *by provider* choice from 1.2.1 is dropped silently.
* **The cost line is legible and sits where the bars are.** Its points are at the column
  centres rather than the column edges, the 2 px line runs over a 4 px halo in the page
  background so it reads over any band, every data point is a dot, and the legend key is drawn
  the same way.
* **A young window that is already heavy is judged, not excused.** `measuring` — the state
  right after a reset in which no verdict is coloured — now needs both a young window
  (`pace.minElapsedPercent`) and a bill of at most twice the tolerance (10 points at `normal`).
  Sixty percent used two percent into the window shows yellow in the bar, the status bar and the
  sparkline alike, and can raise a pace alert; it used to show green.
* **The sparkline is one line, and only the turn of a window is neutral.** A stretch without
  readings is drawn straight across, from the last reading before it to the first one after,
  instead of a dashed bridge or a hole. The stroke into a reading the window turned over before
  — the reset time moved, or the value fell by five points without one, the rule the reset
  history already splits cycles by — wears the provider colour instead of a pace colour; every
  other stroke keeps the pace colour of its later reading, and a reading of 0 % is on pace with
  or without a clock. (1.2.1 coloured the fall at a reset in the pace colour of the new window.)
* **The Tokens section sits above the filter bar and follows no chip.** Its rows are fixed
  periods — the two running windows, today, the last 7 and 30 days, this week, this month, all
  time — of every provider and model; the *Selected range* and *previous period* rows are gone
  (the key figures, the chart and the models table carry the range), and the composition bars
  and the cache economy cover the last 30 days and say so. The default section order is now
  `quota, tokens, summary, kpis, …`; a stored order is kept as it is, and a `tokens` entry listed
  after a filtered section stays below the bar.
* **The filter bar is one labelled block.** A row each for *Range*, *Providers* and *Models*
  with the chips aligned in a column; `today`, `7d`, `30d` and `custom…` are visible and the
  rest fold behind `more ▾`; the range caption sits at the end of the Range row; the models fold
  behind `models (N) ▾` once there are more than four; refresh is an icon button at the right.
* **Sections are set apart.** Every section is separated from the one above by a rule and a
  fixed gap, folded or not, so a collapsed Summary no longer glues to the filter bar; the two
  quota cards are divided by a hairline as well.

### Removed

* **The Forecast section.** Its cards repeated the forecast line every quota card already
  carries, and its *Local usage in window* and per-project attribution tables answered a
  question nobody had asked. The forecast itself is unchanged: the sentence stays on the quota
  card and in the tooltip, the status-bar forecast entry and the forecast alert stay. A
  `dashboard.sections` list that still names `forecast` is accepted and the entry ignored.

### Fixed

* **Every reading looked like a reset.** Claude Code's usage cache reports a window's reset time
  with sub-second jitter from one read to the next, and an idle Codex window's reset time rides
  along with the clock. The exact comparison took each of them for a new window: the reset
  history split into one-sample cycles, no reading was ever thinned as a repeat, and the
  sparkline — once its reset strokes were neutral — was neutral from end to end. Reset times
  are now compared with a half-minute tolerance, a clock that only moved by the time between two
  readings is not a reset, and the one rule (`resetRule.ts`) serves the reset history, the
  thinning anchors, the forecast and the sparkline alike.
* The `dashboard.sections` enum descriptions in the manifest were listed in a different order
  than the values — the settings editor described `quota` as the summary and vice versa. A test
  now checks every enum in the manifest against its descriptions.

## 1.2.1 — 2026-09-04

### Added

* **The daily chart stacks by model.** A second selector beside the metric — *by provider* /
  *by model* — splits every column into the five largest models of the range, each in its own
  colour across all columns, and folds the rest into one `other` band; the column total is the
  same either way, because a stack is a partition of the same figure. The legend names the
  models verbatim, a click on a column still opens that day, and the choice is remembered with
  the rest of the panel state. The plot is twice as tall (240 px) for both stacks.
* **The models table shows what the totals table shows.** Usage, fresh input, cache write 5 m
  and 1 h, cache read, output, reasoning, requests, hit rate, per request, API cost and share —
  the same helpers, the same `–` for an absent figure, and a single-model table adds up to the
  totals row column by column. Every column sorts on its raw count rather than on the rounded
  label. The markdown view carries the same figures, plus the provider and cost-share columns it
  has the room for.
* **Seven-day sparklines, coloured by pace.** The line under each quota window now spans a
  fixed seven days on a time-proportional axis of 15-minute slots: a night without VS Code is
  as wide as a night, not one notch. Each stretch is drawn in the colour the bar showed at the
  time (green, yellow, orange, red), a hole with no reset inside is bridged by a dashed grey
  line — *unmeasured*, not a claim — and a hole that contains a reset stays a hole. The quota
  history is thinned as it is written so this stays bounded: one sample per window and quarter
  hour inside the last seven days, one per hour beyond, with the samples around every reset, the
  first and the peak of every cycle and a third reading of a short one always kept, so the reset
  history reads the same before and after thinning; seven windows come to about 4 700 samples a
  week and stay under the 20 000 cap even at 90 days of retention.

### Changed

* **The quota card lost a line per window and gained its verdict up top.** The pace verdict
  (`▲ 9 % ahead of pace`) sits in the header row between the window label and the percentage,
  wrapping on a narrow sidebar instead of clipping. The bar paints the pace gap: ahead of time,
  the fill beyond the elapsed marker is darker; behind time, the track between the fill and the
  marker is a stronger grey than the rest of the track — the marker itself is unchanged. Gone
  from every view: the sustainable-rate line (`~17.9 %/h keeps it to the reset`) and the
  `measuring · …` hints; a window too young to
  judge simply shows no verdict — in the card, the Summary and the clipboard export alike — and
  a forecast still measuring prints the bare state word `measuring` in the Forecast section and
  nothing on the card. Gone from the dashboard card only: the `official page` link and the
  freshness row — the markdown view keeps both (the official page as a line of its own now),
  and the tooltip keeps the reading's age and the official page as the link on the provider
  name, as before.
* **The weekday × four-hour grid draws whatever days it has.** It used to hatch every cell
  below three distinct days, which on a 7-day range is every cell, and said nothing about it.
  A cell is now filled from the days that touched it and hatched only where no usage day did;
  the caption states the basis — `based on 1 week — a record, not a habit` below three weeks,
  the plain `based on N weeks` from there on (a 30-day range worked on every day says `5 weeks`,
  rounded up from 30 days) — counting weeks from the days with usage, not from the length of the
  range. A legend line explains the hatch.
* **The `Price` column is gone** from the models table and the markdown table. Where a rate
  came from now lives on the cost it qualifies: the tooltip of the API-cost cell, a `⚠` when a
  related model's rates stood in, and the footnote as before.
* **The quota cards lead the dashboard.** The default section order is now `quota, summary,
  kpis, …`: the bars for Claude Code and Codex come first, everything statistical follows.
  The range, provider and model chips filter the statistics and not the quota cards, so the
  filter bar moved down with them — it sits below the `quota` and `context` cards that lead
  the list and above the first section it applies to. A first-run or preview notice still
  stands above everything, because it qualifies every figure on the page. The Quick Pick and
  the markdown view follow the same order. A configured `tokenPace.dashboard.sections` is
  left exactly as it is.

### Fixed

* **The cost line drew across the sections below the chart.** The overlay is an inline SVG
  with only a viewBox; without an explicit size a replaced element takes the plot's width and
  derives its height from the 1:1 ratio, so it was as tall as the plot was wide and the line was
  stretched over the models table and the heatmap. It now has the plot's exact size.
* **The chart's dropdowns were unreadable** — light option text on the light native popup.
  Selects and their options take the theme's dropdown colours, and the page declares the colour
  scheme of the theme so the popup is painted dark in a dark theme.
* **Quota-history retention never held on disk.** Saving merged the file back into memory and
  resurrected every sample the prune had just dropped. A save after a prune now applies the same
  retention, thinning and cap to the merged result.

## 1.2.0 — 2026-09-04

### Added

* **Context window of the current Claude Code session.** When the status line is connected,
  the mirror already carries `context_window`; it is now shown as its own dashboard section
  (`context`, not on by default), a Quick Pick row, a markdown section, and an optional status
  bar entry (`context` in `tokenPace.statusBar.show`, e.g. `ctx 64%`). It is labelled *current
  session, via the status line* everywhere it appears: it describes **one conversation**, not
  the account, and it is not comparable to a quota window. Without a window size in the payload
  there is no percentage and no bar — only the token count. Nothing here is derived from the
  local token counts; no status line means no card, never an estimate.
* **`tokenPace.planName`** — the plan name shown beside the provider title, per tool
  (`{"claude": "Max 20x"}`, 40 characters max). Display only: Token Pace never derives a limit,
  a window or a denominator from it. A name a provider states itself always wins, and a name
  out of the settings prints as `plan Max 20x (as configured)` so the two can be told apart.
  `~/.claude.json`'s `oauthAccount` is still never read.
* **Records.** A new dashboard section (`records`, not on by default), a Quick Pick group and a
  markdown section for the extremes of the selected range: its peak day, its longest run of
  consecutive days with usage, and the top models, projects and sessions. `tokenPace.dashboard.topN`
  (default 5, 1–20) caps how many rows each table lists — never what is counted, so the shares
  beside the rows stay shares of the whole range. Rolled-up month buckets have no day left in
  them and take part in neither day record; how many were left out is stated. A day before the
  first ingest is unwatched, not idle, so it neither breaks a streak nor counts as a zero — the
  same rule the heatmap follows. The two lower tables need `tokenPace.attribution` and say so
  instead of standing empty.
* **Local five-hour estimate where a provider reports no window.** One line on the quota card,
  identical in all three views: *Local estimate — 412k tokens in the last 5 h, first counted at
  09:00. Not the provider’s window; no limit is known.* It counts locally ingested tokens and
  carries no percentage, no bar, no pace, no forecast and no alert — there is no limit behind
  it, and inventing a denominator would turn an estimate into a fake quota window. It appears
  only while that provider has no window at all, and the status bar is unchanged: a problem
  state stays a problem state.
* **Tool-usage statistics.** How often each tool was called, by name — a new dashboard section
  (`tools`, not on by default), a Quick Pick group and a markdown section, capped by the same
  `tokenPace.dashboard.topN` the records use. Every row carries the calls, the share of the
  calls counted in the range and the models that made them; nothing carries a limit, because a
  tool call has none. Names only: never an argument, a path or a result. Counting lives in a
  side table beside the buckets, so no sum, no CSV column and no bucket key changes, and at
  most 100 distinct names are kept per provider and day — a day that goes past that says so
  instead of showing a short list as a complete one. The snapshot is version 6 and reads
  version 5 forward with an empty table, so no upgrade forces a cold re-read; the section
  states the first day it actually has rows for rather than showing a quiet week that was
  never measured. The rows are kept for at most **90 days** — and for less when
  `tokenPace.retentionDays` is shorter — because a table keyed by day × model × name cannot be
  carried as far as a rolled-up bucket: on the default retention a `year` or `all` range shows
  tokens for 400 days and tools for 90, and the section says which day its rows start at.
* **Exports carry the tool table.** *Export CSV…* writes a second file beside the one you pick,
  `….tools.csv` with `day, source, model, tool, calls`, announced in the save dialog before
  anything is written — never a per-bucket column, which would be an invented split of a
  figure nobody measured that way. *Export JSON…* gains `tools[]` and `toolsTruncated`, and its
  `schema_version` is therefore `2`; everything version 1 wrote still means the same thing. Its
  save dialog names the tool names too: both export paths make the same promise about the same
  data, because the dialog is the last moment to say no.
* **Budgets — a limit you state yourself.** `tokenPace.budgets` takes a list of
  `{scope, period, unit, limit, label?}` entries (`total`/`claude`/`codex` × `day`/`week`/`month`
  × `usd`/`tokens`), measured against the locally counted usage: a new dashboard section
  (`budget`, not on by default), a Quick Pick group, a markdown table, a line in *Copy usage
  summary*, and an optional status bar entry (`budget` in `tokenPace.statusBar.show`) showing
  the budget closest to its own limit. **USD here is the hypothetical API equivalent, not a
  bill**, and unpriced models make the spend — and therefore the share — a lower bound, marked
  `⚠` like every other lower bound. A token budget and a money budget are never added, averaged
  or ranked against each other; only their shares of *your* own limit are comparable. A period
  with no local data shows a dash rather than 0 %, and the end-of-period projection is the same
  rule the calendar card uses: per elapsed day, silent below five active days, always `~`.
  Periods follow your zone, day boundary and start of week; an entry with an unknown scope,
  period or unit — or without a finite limit above zero — is dropped whole rather than repaired.
  A budget nothing can measure — `usd` while `tokenPace.showCost` is off — keeps its row with
  a dash in every figure and names what is in the way, so no view can answer *No budget
  configured* about a settings file that configures one.
* **`tokenPace.alerts.budgetPercent`** (default `0` = off) notifies once per period when a
  budget passes that share of its own limit. Upwards only, one message per period, and gated on
  the transcript history having been read rather than on a quota reading's freshness — a budget
  comes from the local buckets, so a provider's staleness rule says nothing about it.
* **A German manifest.** Everything `package.json` contributes — the store listing, the display
  name, all 20 command titles, the view and walkthrough texts and every one of the settings'
  descriptions, enum descriptions and deprecation notices — now lives in `package.nls.json` as
  269 `%key%` placeholders, with a complete German translation in `package.nls.de.json`. VS Code
  picks the file that matches its display language and falls back to English for anything a
  bundle does not have, so nothing can be missing at worst — only English. Setting ids, enum
  values, file paths and the JSON examples inside the descriptions are the same in both
  languages, because they are what a reader copies. What the extension *renders* — status bar,
  tooltip, dashboard, text views, exports — stays English for now: those sentences are assembled
  from fragments, de-duplicated against one another and asserted verbatim by the tests, so they
  need a vocabulary seam rather than a search-and-replace. `test/nls.test.ts` checks that every
  key the manifest uses resolves in both bundles, that neither bundle carries a key nobody uses,
  and that no translation quietly drops a `#tokenPace.x#` setting link, a `command:` link or a
  fenced example.

### Changed

* The privacy promise now states exactly what a tool call leaves behind: prompts, responses,
  tool arguments and tool results are still never stored, logged, exported or displayed, and
  the name of a tool with its day, model and count is what the new section is made of. The
  `tokenPace.attribution` description says the same.

### Fixed

* **Settings changes apply without a reload again.** The check that asks whether a change
  touched any `tokenPace` setting had spelt the section `tokenPace.tokenPace`, which nothing
  ever matches, so since 1.0 every edit — status bar entries, dashboard sections, plan name,
  budgets, alert thresholds, quota source — quietly waited for the next window reload. The
  bare namespace is now passed through as the workbench expects, and an activation test edits
  a setting and watches the status bar follow.
* At a sidebar narrower than 320 px the tables stack into `label: value` cards, and a long
  value — the new tools section is the first with one — ran past the card edge instead of
  wrapping, readable only by scrolling sideways through the layout that exists to avoid
  exactly that. Stacked cells now wrap; real columns still never break mid-figure.
* A stored snapshot whose bucket or tool row named a provider this build does not know — a
  hand-edited or foreign `globalStorage` file — was restored as if it were real, and the first
  read of it threw inside the view model. The views swallow that, so it showed as a blank
  dashboard rather than as a stated absence. Such rows are now rejected where the rest of the
  snapshot is validated, and the reading rule itself stays total: an unfamiliar provider gets
  the plain input count instead of an exception.

## 1.1.0 — 2026-09-04

A round about the first ten minutes: better defaults, words that say what they mean, and a
place to look things up. No new data source, no new number — the same measurements, stated
more plainly.

**Your explicit settings are untouched.** Only defaults moved, and a default only applies
where you never set the key yourself.

### Please read before updating

* **`engines.vscode` is now `^1.106.0`** (was `^1.104.0`). The dashboard lives in the
  secondary sidebar, and `contributes.viewsContainers.secondarySidebar` only became a stable
  contribution point in VS Code 1.106 — in 1.104 it was behind the `contribSecondarySideBar`
  proposed API, so on 1.104 and 1.105 the container was never registered. The old floor was
  simply wrong. Editors on an older VS Code base (Cursor and Windsurf at the time of writing)
  cannot install this version; VSCodium tracks the VS Code releases and can.
* **Four defaults changed**, each because the old one asked the user to configure their way to
  the obvious behaviour:
  * `tokenPace.windowSelect`: `all` → **`worstPace`**. Nine status bar entries were the first
    thing most people turned off. `worstPace` gives each tool exactly one entry — the window
    that needs attention. `all` is still there.
  * `tokenPace.clickAction`: `menu` → **`dashboard`**. A click now opens the panel; the menu
    is one command away and still the default target of a problem-free right-hand path.
  * `tokenPace.alerts.thresholds`: `[]` → **`[90]`**. One notification, at 90 %, only while
    the window is also ahead of pace, only more than an hour before its reset, and never from
    a stale reading. **Emptying the list still switches notifications off entirely.**
  * `tokenPace.tooltipExplanations`: `true` → **`false`**. The paragraphs are worth reading
    once, not on every hover. The uncertainty markers (`~`, `⚠`) and the provenance line were
    never covered by this setting and still are not.
* **The `ctrl+alt+shift+q` keybinding for *Fetch Quota Now* is gone.** Two global chords for
  one small extension is greedy, and fetching is reachable from the status bar click, the
  tooltip footer, the actions menu, the panel title bar and the Command Palette. *Open
  Dashboard* keeps `ctrl+alt+shift+t` / `cmd+alt+shift+t`, and the new boolean
  `tokenPace.keybindings` switches it off from the settings UI instead of requiring a `-` rule
  in `keybindings.json`.
* **The remote hint now offers to do the move itself.** On a remote host with no transcripts,
  the notification's *Run Token Pace locally* button writes `"remote.extensionKind"` into your
  **user settings** (merged, so other extensions' entries stay) and offers a reload. That is a
  third write outside the extension's own storage, and the only one that is not consent-gated
  — the click *is* the consent. It is offered at most once per machine, only where nothing was
  found at all, and the manual edit it replaces is still documented in the README.
* **Four more settings are machine-scoped**, so a workspace can no longer make decisions about
  credentials: `tokenPace.quotaSource`, `tokenPace.writeQuotaCache`, `tokenPace.userAgent` and
  `tokenPace.credentials.keychain`. A synced or workspace-level value for these is ignored in
  favour of the machine-level one.
* **`tokenPace.timezone` and `tokenPace.dayBoundaryHour` moved from the Dashboard group to
  General**, because they govern the status bar summary as well. The keys are unchanged.

### Changed

**Words**

* The pace verdict is stated in the unit the figure above it uses: `5 % ahead of pace` instead
  of `5 points ahead of the clock`, and `36 % of the window still spare` instead of
  `36 points in reserve`. The sustainable rate reads `~18.8 %/h keeps it to the reset` instead
  of `points/h`.
* The KPI label `Ø per active day` is now `Avg per active day`, in all three views.
* The command *Token Pace: Menu* is now *Token Pace: Show Actions Menu*, and the menu itself
  gained *Show usage as text (Markdown)* directly after *Open dashboard*.

**Status bar**

* The token and cost entries always print their period: `Σ 2.6M · today`, `~$1.23 · today`.
  A bare `Σ 2.6M` did not say what it summed.
* Every countdown is introduced by the word `resets`: `· resets 6h45m`. A bare `· 6h45m` was
  one glance away from the `$(history) 12m` age suffix, and the two move in opposite
  directions.
* **The two alarm states are said in words**, next to the figure: `100% exhausted` and
  `100% limit reached`. The `$(warning)` icon, the `⛔` emoji and the alarm background are the
  three channels that carried them, and `indicator: color`, `colorMode: monochrome` and a
  high-contrast theme each remove one. The words survive all three.
* The repair action of a problem state is now one table for all of it — status bar click,
  tooltip footer, dashboard card, Quick Pick and text view. `403` and “no reading, no named
  cause” now open the log (where the reason actually is) rather than a browser tab or another
  fetch, and a missing cache file offers *Re-read history*, which also picks up a file that has
  appeared since. The table is in `docs/status-bar-states.md` and in the README, and a test
  compares both against the code.

**Dashboard**

* The KPI row starts with a **today** tile (usage today, with its cost while `showCost` is on).
* KPI deltas are coloured by what the change means, not by its sign: more usage, cost and
  requests read as the bad direction, a higher cache hit rate as the good one, and active days
  and the per-day average carry no judgement and stay neutral.
* **Sections collapse.** Every header is a toggle, and what you collapse is remembered with the
  rest of the view state. The model chips fold behind a `models (N)` toggle above four, and the
  custom date fields stay hidden until the range actually is a custom one or you open them with
  the `custom…` chip.

**Settings**

* The groups are ordered the way they are used: the power-user settings (`labelMaxChars`,
  `resetHourCycle`, `overflowDisplay`, `diagnostics.includeNetworkSetup`,
  `codexAppServer.mode`, `credentials.keychain`, `leaderElection`, `pollOnlyWhenFocused`,
  `calibration.show`, `pricing.showListPrice`) sit at the end of their group, and the
  deprecated `tokenPace.windows` sits behind everything.
* Descriptions say up front when a setting does nothing: `pace.tolerancePoints` and
  `pace.minElapsedPercent` only apply with `pace.sensitivity: custom`, `barStyle` only bites
  for `barGlyphs: blocks`. Cross-references were added where one setting silences another —
  `showCost` ↔ the `cost` entry, `quotaHistoryDays` ↔ the `forecast` entry and the forecast and
  history sections.

### Added

* **A walkthrough**, *Get started with Token Pace*, in *Help → Get Started*: what the bar and
  its colours mean (with a *Preview status bar states* button), where the quota figures come
  from and what “poll” means (with *Fetch quota now*, *Connect Claude status line* and
  *Open settings*), and the dashboard. The second step quotes the network-consent disclosure
  in full — the same text the dialog shows, including the sentence about identifying as the
  Claude Code client — so the terms can be read before the dialog ever appears. A test
  compares the two, line by line.
* **`tokenPace.keybindings`** (default `true`) — see above.
* **README:** screenshots of the status bar and of the dashboard (rendered from preview data,
  never from real usage), which now also ship inside the `.vsix`; a *Words used here* glossary of the nine terms the
  extension leans on; and an *If the bar says …* section covering every problem state with its
  exact bar text, its cause and the action its click performs.

## 1.0.0 — 2026-09-03

The 1.0 release. Everything the extension shows is now traceable to a source, a formula and a
date; everything it does not know is stated as unknown rather than rounded to zero.

### Please read before updating

* **The persisted snapshot moved to schema version 5.** The first start after the update
  discards the old snapshot and re-reads every transcript once. Nothing is lost that the
  transcripts still hold — Claude Code deletes its own after about 30 days, so anything older
  than that only ever existed in the snapshot and cannot come back.
* **The status bar item ids changed** from index-based to content-bound
  (`tokenPace.quota.claude.session.300` instead of a position). VS Code remembers hidden
  entries per id, so an entry you had hidden by right-clicking the status bar reappears once;
  hide it again and it stays hidden.
* **`tokenPace.windows` is deprecated** in favour of `tokenPace.windowSelect`, which has four
  more values. The old setting is still read while `windowSelect` is at its default `all`, so
  an existing `"leading"` keeps working; setting `windowSelect` to anything overrides it.
* **The order of `tokenPace.statusBar.show` now matters.** The array is the display order —
  drag the rows in the settings UI to sort the bar. It also gained `forecast` as an entry.
* **The pace verdict no longer flips at the first point ahead of the clock.** By default a
  window has to run more than 5 percentage points ahead, and at least 3 % of the window has to
  have elapsed before any colour is shown at all. `tokenPace.pace.sensitivity` picks
  `relaxed` / `normal` / `strict`, or `custom` for your own two numbers.
* **`extensionKind` is now `["ui", "workspace"]`.** The extension can run locally or inside a
  remote, and VS Code runs it locally by default. If Claude Code or Codex runs in WSL, SSH or a
  container, set `"remote.extensionKind": {"frederik.token-pace": ["workspace"]}` — editing
  `package.json` and rebuilding is no longer necessary.

### Fixed

* Status bar item ids were derived from the item's position, so hiding one entry hid whatever
  moved into its place after the next update. Ids are now bound to the content they show.
* A percentage left over from a window that had already reset was shown as if it were current.
  Such a window now reads `reset due` until a reading newer than the reset arrives, and one
  extra fetch is scheduled just after the reset (with jitter, once per window and cycle) to get
  that reading. The gauge is never zeroed by us.
* A Codex rollout re-read from the start after rotation or an atomic replacement kept its old
  cumulative baseline, which swallowed every event up to the previous total. The derived
  per-file state is now reset before the first line of a re-read.
* Tail offsets advanced by the length of the decoded string rather than by the bytes consumed,
  so a single invalid UTF-8 sequence shifted every later offset in that file.
* A read cut short by the size cap recorded the file's full size as consumed, so the next sweep
  took the untouched remainder for an unchanged file and skipped it.

### Added

**Status bar**

* `tokenPace.density` (`full` / `compact` / `minimal`), so a provider's windows can collapse
  into one entry, or every provider into one. Problem states are never folded.
* `tokenPace.windowSelect` with `worstPace`, `session`, `weekly` and `auto` on top of `all` and
  `leading`. `auto` shows session windows only, unless every session window is below 30 %.
* Four bar glyph sets (`blocks`, `shapes`, `dots`, `pie`) and a time-progress style
  (`marker` / `bar` / `none`), because block elements are not shipped in every status bar font.
* `tokenPace.indicator`: the pace verdict as a glyph (`▲` / `▲▲`) as well as, or instead of, a
  colour — colour alone is invisible to red-green colour blind readers.
* `tokenPace.percentMode: remaining`, carried consistently through item, bar direction, tooltip
  header and legend.
* Reset countdowns (`resetFormat`, `resetHourCycle`), a reading age in the entry
  (`showAgeInItem`), custom labels per provider and per window id (`labels`, `labelMaxChars`).
* Named problem states — no token, token expired, consent, retry, offline, quota off, 403,
  sign in, no codex, paused, follower, empty — each with its own repair on click.
* Four contributed theme colours (`tokenPace.paceOk`, `paceWarn`, `paceAhead`, `stale`),
  overridable in `workbench.colorCustomizations`, plus `colorMode: monochrome`.
* A tooltip with the window table, forecasts, freshness, provenance and an action footer;
  `tokenPace.tooltip` and `tooltipExplanations` control how much of it is built.
* **Token Pace: Preview Status Bar States** renders synthetic versions of every state for 60
  seconds, in their own id space, so a format setting can be judged without waiting for the
  state to happen. **Token Pace: Menu** and **Cycle Status Bar Windows**; keybindings for the
  dashboard and for a forced fetch.

**Pace**

* The verdict is one shared module: a tolerance band in percentage points, a minimum elapsed
  share, `binary` or `graded` warning levels, and one wording used by the status bar, the
  tooltip, the dashboard and the alerts.
* The sustainable rate — what would just last until the reset — per hour and per day.

**Dashboard**

* Thirteen sections in a configurable order: summary, quota, key figures, tokens, chart,
  models, activity heatmap, time of day, forecast, reset history, projects, sessions and data
  quality.
* Range chips (`today` … `all`) plus a custom date range, provider and model filters, a sortable
  model table, six chart metrics with an optional cost line, a per-day drill-down, a calendar
  heatmap with streaks and variability, and an hour profile with a weekday × 4-hour grid.
* Previous-period deltas on every KPI, calendar periods with an end-of-month projection that
  shows its derivation, cache economy as an explicit counterfactual, and a plan factor from
  `tokenPace.planPriceUsd`.
* A rule-based summary digest: three to five sentences, each with its figure and its basis, no
  advice.
* `tokenPace.dashboard.mode` switches between the webview, a QuickPick and a read-only markdown
  document. All three read one view model, and a test counts the rows of one against the other.
* Timezone, day boundary hour and start of week are configurable; they change the display only.

**Quota sources**

* Three new sources besides the external cache file and our own fetch: the `rate_limits` block
  Codex writes into its own transcripts, the `cachedUsageUtilization` object in
  `~/.claude.json`, and the mirror file of the new Claude status-line bridge.
  `tokenPace.claudeQuotaSources` / `codexQuotaSources` decide which may be used. The freshest
  source that has data wins; the configured order only breaks ties, and fields are never merged
  across sources.
* `tokenPace.userAgent`, `credentials.keychain` (macOS `security`, Linux `secret-tool`),
  `pollOnlyWhenFocused`, `leaderElection`, `codexAppServer.mode: persistent`, and
  `writeQuotaCache`.
* The cache file format is now a documented contract with a `schema_version`
  (`docs/quota-cache-format.md`), including `blocked_until`, `providers_error` and the rules a
  writer has to follow.
* Network errors are classified into named states — timeout, TLS interception, proxy
  authentication, 401, 403, 429 — each with its own repair step, and never quoting the
  exception.

**History and forecast**

* A persisted quota time series (`quotaHistory.json`, `tokenPace.quotaHistoryDays`, default 30)
  with a write guard that keeps replayed state out, an account fingerprint that keeps two
  accounts apart, merge-on-save between windows, and gaps drawn as gaps.
* Burn rate, exhaustion ETA, end-of-window projection and lockout time as named states —
  `measuring`, `idle`, `eta`, `resetsFirst`, `stale`, `full`, `none` — with a stated confidence
  and the number of readings behind it.
* A reset retrospective over completed cycles: how often the window hit the limit, how much was
  left unused. Silent below three complete cycles.
* An opt-in calibration band (`tokenPace.calibration.show`): local tokens per quota percentage
  point, as a median with its minimum and maximum. Never applied as a multiplier to anything.

**Alerts**

* Threshold, pace-flip, forecast and use-it-or-lose-it notifications — **all off by default**.
  One message per window and reset cycle, only on escalation, never from a stale reading,
  consolidated per provider, with a “Not today” snooze until the next local midnight.

**Cost**

* The price table is dated (checked 2026-09-02, legacy Anthropic rows 2026-08-13) and every
  rate carries the day it was read; a bucket no rule covers is marked as approximate.
* Fast mode is priced only where the table publishes fast rates — today Claude Opus 4.6 alone.
  Fast usage of any other model is reported as unpriced with the reason *fast rate unknown*
  rather than billed at the standard rate.
* US-only inference carries its 1.1× surcharge; web search is billed at $10 per 1,000 calls.
* `tokenPace.pricing.multiplier`, `pricing.showListPrice`, and `unknownModelPricing: family` as
  an opt-in fallback to the newest priced model of the same family, marked wherever it is used.
* `tokenPace.customPrices` now merges field-wise over the built-in table, so a single rate can
  be corrected, and model keys are normalised before lookup.

**Data**

* Counts are stored per UTC hour and rolled up into days after `hourRetentionDays` (45) and into
  months after `retentionDays` (400), preserving sums exactly.
* Reasoning tokens, `server_tool_use` counters and the four pricing tiers (`standard`, `fast`,
  `us`, `fast-us`) are counted and shown.
* `tokenPace.attribution` adds opt-in per-project and per-session figures: project basenames or
  salted hashes and session ids, never a full path, a file name or anything from a transcript.
* `claudeDir` / `codexDir` accept several directories; Codex `archived_sessions/` and Claude's
  XDG location are found as well.

**Export and diagnostics**

* **Export CSV…** (18 columns per bucket plus a `TOTAL` row that says when it is a lower
  bound), **Export JSON…** (with range, timezone, pricing provenance and notes) and
  **Copy Usage Summary** as markdown. Days without data produce no row.
* **Copy Diagnostics** builds its report from a field allow-list — an unknown field makes it
  throw — with paths shortened to `~` and proxy credentials masked. No token, no transcript
  content, no object dumps.
* **Clear Stored Data…** lists everything on disk with its size and deletes what you pick, and
  a `vscode:uninstall` hook removes the extension's storage directory on uninstall.

**Multi-window**

* An advisory lease in `globalStorage` elects one window to read and fetch while the others
  follow its files. In doubt a window polls itself: one extra request beats stale figures
  forever. A follower says so in the tooltip and still fetches on request.

**Claude status-line bridge**

* **Token Pace: Connect Claude Status Line…** registers a bundled script as Claude Code's
  `statusLine.command` and mirrors its status JSON into `globalStorage` — the only official,
  network-free source for the Claude quota percentages. Opt-in, behind its own consent dialog,
  with a byte-exact backup of `settings.json`, chaining of an existing status-line command,
  a refusal to touch a file that does not parse, an exact restore on **Disconnect**, and
  detection of `settings.local.json` or managed settings that would shadow the install.

**Tests, CI and the privacy check**

* A `node:test` suite over synthetic fixtures only, covering the parsers, the aggregator, pace,
  prices, statistics, forecast, view model, status bar texts, serialisers, storage and the
  bridge; plus an invariants suite for the anti-fake rules.
* CI runs type check, build, tests and the privacy check on ubuntu, macOS and Windows, next to
  CodeQL, a dependency review and a gitleaks scan.
* `npm run check:privacy` scans the shipped bundles for every `http(s)` literal and fails the
  build on anything outside a small allow-list, so “no network access by default” is checked
  mechanically rather than promised.
* A tag push now also publishes to **Open VSX**, which is what makes the extension installable
  in VSCodium, Cursor and Windsurf.

### Changed

* `.vscodeignore` is now an allow-list — everything is excluded and only the files that ship
  are named back in — so nothing can slip into the `.vsix` by being added to a directory that
  happened not to be listed. `docs/*.md` is among the files that ship, so the cache file
  contract and the status bar state table are available offline.
* The dashboard is rebuilt: updates are per section, so a one-second refresh no longer resets a
  sort order or the scroll position, and every message the webview sends back goes through an
  allow-list that accepts a range, a sort, a filter, a metric, a drill day or one of nine named
  commands — never a path, never a setting. No external resource of any kind is loaded.
* The extension declares support for untrusted and virtual workspaces. In Restricted Mode the
  two opt-in writes are disabled.
* The tooltip's window table gained a **Pace** column: it names the difference between usage
  and elapsed time in percentage points, tolerance or not, instead of leaving the verdict to
  the colour alone.

### Deprecated

* `tokenPace.windows` — use `tokenPace.windowSelect`. It is still honoured while `windowSelect`
  is at its default, and will be removed in a later release.

## 0.9.0 — 2026-09-02

First release prepared for the Visual Studio Marketplace, under the name
**Token Pace — Claude Code & Codex** (previously “AI Token Usage”).

### Renamed

The extension is published as **Token Pace — Claude Code & Codex**. Three identifiers moved
with it, which matters only to anyone who ran a pre-release build:

* Extension id `frederik.ai-token-usage` → `frederik.token-pace`. The old copy does not
  update to the new one; uninstall it.
* Settings prefix `aiTokenUsage.*` → `tokenPace.*`. Existing entries in `settings.json` keep
  the old prefix and are silently ignored — rename them.
* Command prefix `AI Token Usage:` → `Token Pace:`.

The persisted state lives under the extension id, so the first start after the rename does a
full re-scan of the transcripts instead of resuming. Nothing is lost; it just takes a moment.

### Relicensed

From MIT to **AGPL-3.0-or-later**. The extension reads an access token, and the assurance
that it only does what it claims rests on the source being readable. Copyleft carries that
assurance forward: a modified version has to ship its source whether it is distributed as
software or merely offered as a network service. Private use and private modification stay
unrestricted.

### Changed — please read before updating

* **The extension no longer makes any network access on its own by default.**
  Previously `quotaSource: "auto"` fetched directly on Windows. It now reads the cache file
  on every platform and asks nothing unless there is nothing to show.
* Fetching the quota requires **explicit one-time consent**. The dialog names the endpoint,
  the credential file, the fact that the request identifies itself as the Claude Code client,
  and what is not done with the token. The answer is stored per machine and never synced.
* `quotaSource` now behaves identically on all platforms. The Windows special case is gone.

### Added

* Command **Token Pace: Reset Network Access Decision** to put the question back.
* One-time, dismissable offer to enable fetching — shown only when no quota data exists at
  all, so anyone served by an external poller is never asked.
* Store logo (`media/logo.png`), gallery banner, keywords, categories and repository links.
* Prices for **Claude Fable 5.1** (`claude-fable-5-1`) and **Claude Mythos 5.1**. Fable 5.1
  reads cache at a flat $0.25/MTok rather than the usual 0.1x of the input rate, so the
  price helper now takes an explicit cache-read rate; deriving it would have overstated
  cache-heavy usage fourfold. The Mythos 5.1 cache-read rate was not confirmed at launch and
  uses the standard multiple until it is.

### Notes

Token counts have never needed network access and still do not. Declining consent costs only
the quota percentages; everything read from the local transcripts keeps working.

## 0.8.3

* Dollar amounts of $100 and above are rounded to whole dollars. Below that they stay at
  two decimals. The threshold is applied to the rounded value, so a figure displayed as
  “100” is never shown with cents.

## 0.8.2

* All dollar amounts are shown with two decimals.
* The API-cost figures use the same colour as the other numbers. Green is now reserved for
  the pace indicator alone.

## 0.8.1 and earlier

Development before the first release. In summary:

* Status bar with one entry per quota window, including the model-scoped ones, with bars
  built from Unicode block elements and a marker for how far the window's own clock has run.
* Colour follows **pace**, not level: green while usage is at or below the elapsed share of
  the window, yellow once it runs ahead, red when the window is spent.
* Dashboard in the secondary sidebar: quota, tokens, a 14-day chart and a per-model table.
* Incremental ingest of Claude and Codex transcripts with deduplication by message id,
  replay and fork detection, rotation-safe tailing and a periodic sweep against lost
  filesystem events. The cold start runs on a worker thread.
* Per-model API cost at list prices, with unpriced models named rather than silently
  counted as zero.
* Extra (purchased) usage reported separately from the plan windows.
* Configurable status bar entries and dashboard sections.
* Own quota poller with progressive backoff, as an alternative to an external cache file.
