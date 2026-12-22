<!--
SPDX-FileCopyrightText: 2026 Frederik Marx
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# Building and testing

Part of the [Token Pace documentation](../README.md#documentation).

No runtime dependencies; the bundles are built with esbuild. Building, testing and packaging need Node 22 or later —
`@vscode/vsce` 4 (since 2.1.2) requires it, and CI and the release run 22. Since 2.1.3 they run a pinned patch line,
22.23.x (`check-latest: false` in `.github/workflows/ci.yml` and `release.yml`): `Intl` prints dates from the runtime's
CLDR, and the tests that hold CLDR 48's forms would turn red on a Node 22 with another CLDR without a change to the
code — in September 2026 ICU 77 (CLDR 47) did. The line is moved on purpose, after the suite ran green on the new one.

```bash
npm install
npm run build          # dist/extension.js, dist/scanWorker.js, dist/statusline-bridge.js, dist/agent-hook.js
npm run watch          # the same, rebuilt on change
npm run typecheck      # tsc --noEmit
npm test               # builds the four bundles and the tests, then node --test "out-test/*.test.js"
npm run test:e2e       # the extension-host smoke test in a real window (needs a display)
npm run check:privacy  # http(s) literals in dist/ against the allow-list, the read contract, src/'s network call sites against NETWORK_SITES, and the hook bundle's fs/path-only rule
npm run package        # build + privacy check + vsce package
```

The tests are plain `node:test` with `node:assert/strict` over synthetic fixtures — never a real
transcript. Every module that has to stay testable (and loadable in the scan worker) is free of
any `vscode` import: the parsers, the aggregator, the pace and price logic, the statistics, the
forecast, the view model, the status bar texts, the serialisers, the bridge script and the agent
hook's script. The four bundles are the extension itself, the scan worker, the status-line bridge
script and the agent hook's script (`dist/agent-hook.js`, which the *Set Up the Agent Hook…*
command copies into the extension's storage and Claude Code runs; built on Node's `fs` and `path`
alone, which `check:privacy` enforces).

The wiring test (`test/extension.test.ts` and, since 2.1.3, its parts `extension.part2.test.ts` to `part4`, which share
the fake host and the helpers of `test/helpers/extHost.ts`) runs the real `activate()` against a fake extension
host (`test/helpers/fakeVscode.ts`) that behaves like VS Code where the order of events matters:
once an activation's subscriptions are disposed, a settings change or a change of the window's
focus no longer reaches it. Each test waits for its own activation's cold start — the `Σ` of the
tokens entry on the fake status bar, which only a live activation draws — and never for a
`Cold start done` line in the shared log, which an activation disposed a moment before could have
written; the extension, for its part, drops a cold scan's answer that arrives after the window has
gone. It drops the answer of a cold scan a newer one replaced as well, and since 2.1 its progress: while the first
start waits, the scan an attribution or names switch started reports to the first start's *Reading token history…*
item (*{0} of {1} files*, its own total), and a message the cancelled worker posted before its end is never shown —
the wiring test replays it with a scripted worker in place of `dist/scanWorker.js`, every wait bounded at 10 s.

Since 2.1.3 `test/clockAhead.test.ts` runs every wiring test that copies a dated fixture — the Gemini CLI recordings of
`test/fixtures/gemini/`, dated 30 September 2026 — once more in a child process whose clock and file times stand 400
days ahead (the preload `test/helpers/dateShift.cjs`, used by that test alone): a test whose result depends on today's
date fails there at once, not on the day its records age past a retention. A test that needs such a fixture in the
recent past moves the copy's dates to its own clock.

`node --test` runs the test files beside each other, each in a process of its own, so the suite takes about as long as
its slowest file. Since 2.1.3 the two slowest are split: the wiring test into four files — each with its own fake host
and its own activations, none waiting on another's — and the generated histories of the history carry
(`test/carryScenario.test.ts`, the generator in `test/helpers/carry.ts`) into seeds 1–53 and, in
`carryScenario.part2.test.ts`, seeds 54–100 with the longer batch and the pinned seeds, and beside them 25 histories
of Claude Haiku 5.5, priced by prompt length (`TP_CARRY_LENGTH=<first>:<count>` runs others).
`TP_CARRY_SEEDS=<first>:<count>` runs a fresh batch in the first file, and the second then skips its tests. A test
that needs what an earlier one left behind is a test that fails alone; each makes its own.

A test that measures how long something took takes its bound through `budget()` of `test/helpers/budget.ts`, and its
own timeout through `timeoutOf()`: as written here, ten times as long on a hosted CI runner (`GITHUB_ACTIONS`), so the
timeout never ends a test before its widened bound applies (since 2.1.3; `test/wallClock.test.ts` finds a bare number
or a test of its own reading `GITHUB_ACTIONS`).

The version probe behind the quota fetch's user agent (`test/poller.test.ts`) has every edge
injected — the platform, the `PATH`, the file check and the start of the process —, so its Windows
cases run the same on every runner, and no test starts a process or reads the real `PATH`. A
view-model build copies the buckets once and hands that one copy to every table (one copy instead
of 25; the figures are the same, which a test compares with the copy-per-table path); a statistic
called without that copy, as a test may call one, still takes its own.

Since 1.12 two kinds of test reach beyond their own process, and each cleans up after itself: the Codex app-server's
tests start a stand-in child (`process.execPath` with a small script the test writes) and end it in a `finally`,
asserting its process gone; the notification channels' tests open servers on `127.0.0.1`, port 0 — HTTPS and SMTP
with a throwaway certificate `openssl` makes in a temporary directory, skipped with the reason printed where `openssl`
is not on the `PATH` — and close them. No test reaches the network: the fetch and the sockets are injected, and a
static test holds `test/` free of a real service's host.

Since 1.13 `src/bidi.ts` is the only module that writes a direction mark (RLI, LRI, PDI, RLM), always as an escape —
a test finds no literal bidi control in any file of `src/`, the rule VS Code 1.62 applied to its own sources —, and
every message, Quick Pick, InputBox and progress notification goes through `src/hostUi.ts`, which marks its texts in
a right-to-left language and hands back the caller's own label: a static test finds those VS Code API names nowhere
else in `src/`. The isolate test renders every text of every right-to-left bundle through the marks and holds them
balanced, idempotent and lossless, and a leak test holds the diagnostics, the exports, the markdown document, the view
model, the notifications' JSON fields and every accessible name free of them.

Since 1.14 the project dimension has tests of its own. `src/project.ts` is pure — the slug rule, the key
(`projectKeyOf`, one fixture's twelve digits pinned with the tag and the order of its parts), the name's alphabet
(`cleanProjectName`) and the label every view prints (`projectLabel`) —, and `test/project.test.ts` holds it. The four
attribution readers of `src/agg.ts` — `claudeProjectOf` (the one `slug` segment), `claudeProjectName` (a main line's
`cwd`, under `basename` only), `claudeSessionOf` (`sessionId`) and `codexSessionMeta` (`cwd`, `id`, `forked_from_id`,
`thread_source`) — each have a row in the read contract of `scripts/check-privacy.mjs`, and a leak test puts a
transcript under a synthetic folder path, with a worktree's `cwd` beside it, and finds neither the folder's path nor
the worktree's name in the log, the diagnostics, the status bar, the page, the text views, the exports or the
snapshot's values. The snapshot's schema is `STATE_VERSION` 9 (a bucket may carry a project key; versions 5–8 are read
forward), the export's `EXPORT_SCHEMA_VERSION` 5 (the `project` column), and `AGENT_TABLES_REVISION` stays 10. The caps
have a test that names its bound: 250 synthetic projects, `PROJECT_CAP` + 50, fold to 200 and `other projects` with the
totals exact — the fold's time held under two seconds —, and 2100 session records prune to `SESSION_CAP`, 2000, the
newest kept.

Since 2.0 Gemini CLI's reader has its own: `test/agg.gemini.test.ts` over the small hand-written recordings of
`test/fixtures/gemini/` — synthetic ids and paths, written after Gemini CLI's own writer as its source has it, since
no real recording was opened — holds the four kinds of line, a response written two to four times and counted once,
a rewritten file, a rewind, a subagent's recording, the token mapping and the `total` check, a figure that is no
number, the files never opened, a response on either side of midnight UTC, the roots with and without
`GEMINI_CLI_HOME` and `tokenPace.geminiDir`, the long-context tier, `Snapshot.sources` and the downgrade, and the cap
of counted ids — a recording of 20 100 responses, built in memory and written once into the test's own temporary
directory, keeps 20 000 hashes and counts each response once. The leak tests put a synthetic marker under every field
the reader never reads and find none in any output, and five rows of the read contract name what is read — a
recording's line, a message record, a response's tokens, a tool call and the project marker.

A handful of questions a fake host cannot answer run in a real editor: `npm run test:e2e` downloads
VS Code stable into `.vscode-test/`, starts it with this extension in development mode, every other
extension disabled, a user-data directory of its own and a fresh `HOME` — so the smoke test never
sees a real transcript — and asserts that the extension activates, that every contributed command is
registered, that the status-bar preview runs, that a settings change reaches the status bar without
a window reload, that a change of `tokenPace.language` does too — the status bar turns German and
back to English (1.9) —, and that the dashboard command opens its view. Since 1.10 it also lists
`prompts` among the sections through the configuration API, sees the Prompts section drawn, and asks
the extension's exported API, `promptSendCheck(id)`, what a send would decide with no Claude Code or
Codex terminal open — `noTerminal`, nothing typed. That seam answers a code, never a text, and only
while the extension host runs in test mode; in a normal window it answers `notListed` before reading
anything. Since 1.12 it finds the three notification commands registered and asks `notifyCheck()` — `noChannel`
with no channel set up, no request made —, gated on the test mode the same way. Since 1.13 a ninth check sets
`tokenPace.language` to `ar` and finds every status bar entry with a word opening a right-to-left isolate right after its
icons and closing it, balanced — the first entry given an icon by an empty `tokenPace.claudeQuotaSources` in the
throwaway profile —, and back under `auto` the very English texts without a mark. Since 2.0 a tenth check finds Gemini
CLI's root under the throwaway `HOME` — `test-e2e/run.mjs` writes one synthetic two-line recording into its
`~/.gemini/tmp/` and unsets `GEMINI_CLI_HOME`, so a machine that sets it never points the window at real recordings —
through the API's `rootsCheck('gemini')` (the test mode's alone, as `notifyCheck()`), and the tokens item under
`tokenPace.summary.scope` `gemini` counting that recording's response, where under `claude` it shows no figure. The
run ends with *10/10 checks passed*. The settings check is why it exists
at all: from 1.0 to 1.2 every settings change quietly
waited for a window reload, and ~800 unit tests against a fake host could not see it.

CI runs type check, build, tests and the privacy check on **ubuntu, macOS and windows** — the
transcript readers touch paths, inodes and line endings, and Windows is where the bar glyphs and
the path handling actually differ. The smoke test runs under `xvfb` on ubuntu in a job of its
own, so the unit matrix stays fast. CodeQL, a dependency review and a gitleaks scan run alongside.
Pushing a `v*` tag builds the `.vsix`, creates a GitHub release and publishes to both the Visual
Studio Marketplace and **Open VSX** — the latter is what makes the extension installable in
VSCodium at all. An editor on an older VS Code base than the `^1.106.0` engine floor the secondary-sidebar
contribution point needs cannot install it. Cursor and Windsurf (Devin Desktop since its new name) were such editors until
they rebased: on 22 December 2026 Cursor 3.35 stood on VS Code 1.150 and Devin Desktop 3.18 on 1.149. The extension has
not been tested in either. Each publish step is skipped rather than failed when its
token is not configured, so a fork can produce the `.vsix` without any secrets.

**Commit trailers.** Since 1.5 a commit written with an AI coding assistant names, in its
`Co-Authored-By:` trailer, the model that actually wrote it — so the commits of one release can
name different models, and the history tells which part came from which.

The recipe itself — what to run in which order, the two secrets it needs and the publisher
verification — is in [Releasing](release.md).

## The provider registry (2.0)

Every provider is one entry of `src/adapters/index.ts` — `ADAPTERS`, Claude Code, Codex and Gemini CLI in the order
the views list them —, and the rest of the code asks the entry, never the provider's id. An adapter names itself
(`id`, `title`, `name`, `shortLabel`), says where its files are and which of them are its own (`roots`, and
`matches(name, file)`, which since 2.0 is given the path too: below `~/.gemini/tmp/` only a `.jsonl` in a `chats/`
directory is a recording), reads a line (`ingest`), and states its facts as fields:

* **The cache rule, in one place.** `cacheReadsInInput` (Codex and Gemini CLI report cache reads inside their input,
  Claude Code beside it), `cacheWritesInInput` (since 2.1.3: Codex reports its cache writes inside its input too —
  OpenAI's `cache_write_tokens`), `billsCacheWrite` (Claude, and Codex since 2.1.3), `billsServerTools` (Claude's web
  search, priced per call) and `cacheNote()`, the cache economy's sentence. `freshInput(b)` and `cacheHitParts(b)` are derived from them in
  the registry, and the aggregator's billable figure, the bar's composition line, the statistics' hit rate and
  `costWith`'s price all read those two — where until 2.0 four of them compared the id with `'codex'`.
  `test/cacheRule.test.ts` holds the move to the four old copies on every bucket of the test worlds and a grid of edge
  buckets — a Codex bucket since 2.1.3 to Codex's reading with its writes, and one Codex response with cache writes
  through the Summary, the Models table, the export and the status bar —, and `test/adapters.test.ts` gives a synthetic third rule to Claude's entry for one call and finds Codex's
  figures in all four places.
* **What a provider has.** `quota` (Gemini CLI has none: `QUOTA_SOURCES`, the providers with a quota, is what every
  loop that polls, reads, persists or alerts iterates — a test pins that list of loops), `noQuotaNote()` and
  `retentionNote()` (the Gemini CLI card's two sentences), `quotaSourceIds`, `readQuota`, `poll`, `pollVia` and
  `fingerprintHint` (how a quota is had, if at all), `usagePageUrl` (`null` for Gemini CLI: no page on a new host),
  `requestsAreEvents`, and the two Claude-only features by capability — `hasPromptCache` (the status line's prompt
  cache, the cache watch, keep-warm) and `hasAgentTree` (the agent tables, journals and run records, the subagents'
  share of a window), and since 2.1.2 `filesMove` (Codex alone: it moves its rollouts into `archived_sessions/` and
  back, so *Re-read Token History* keeps it on the larger of the two for a stored read position no sweep found gone).
  Since 2.1 also `clearDataNote()` (*Clear Stored Data…*'s line about the files a program deletes by its own default — Claude Code's and Gemini CLI's, `null` for Codex, which keeps its rollouts; `deleteWarning()`
  lists them in the registry's order), `layoutOwns?(file)` (Gemini CLI's alone: whether a path is one of its recordings
  by the path's own layout, whatever directories are configured — the snapshot's drop of a provider its build did not
  read asks it for a read position no configured directory holds; Claude Code's and Codex's paths say whose they are
  only with their root) and `hasStatusLineSource(source)`, derived from `quotaSourceIds` (whether the provider's quota
  can come from the Claude Code status line — the quota card's `statusLine`, which decides whether the dashboard's
  invitation names the status line).
* **No pair left.** Every record keyed by provider is built from the list (`tableOf`), the quota manager's tables,
  the roots, the scan worker's message, the watchers, the diagnostics and the split of the key figures included, so
  a fourth entry is one more row everywhere.
* **Two modules, one entry (2.1.2).** `src/adapters/read.ts` holds the read side — the names, `roots`, `matches`,
  `layoutOwns`, `isSub`, `ingest`, `resetCursor`, the cache rule and the facts the views ask (`quota`, the notes,
  `quotaSourceIds`, the capabilities) —, and `src/adapters/index.ts` adds the host's side to the same objects
  (`Object.assign`): `usagePageUrl`, `readQuota`, `poll`, `pollVia` and `fingerprintHint`. The extension imports
  `index.ts` and sees one entry per provider as before; the scan worker's modules (`agg.ts`, `scan.ts`, `discover.ts`,
  `prices.ts`) import `read.ts`, so `dist/scanWorker.js` carries no quota reader, poller, credentials, app-server or
  URL — 223,465 bytes instead of 267,374. `check-privacy` holds the built bundle to that (`scanWorkerBundle`: none of
  those modules by esbuild's `// src/…` markers, no http(s) literal, no `child_process` or network module, no
  `fetch(`), and `test/privacy.test.ts` walks `src/scanWorker.ts`'s imports without a build.

**The purity tests** hold that. One finds no title, name or short label spelled out again outside the registry,
one no array literal of two ids, and since 2.0 a third every comparison of a provider id outside it — `=== '<id>'`,
`!==`, `case '<id>':`, `.includes('<id>')`, `adapterFor('<id>')` — counted exactly per file against
`SINGLE_ID_ALLOWED`: seven comparisons in four files, each with the reason of the feature it serves (Claude's own
reader's placement of a transcript, the Codex card's last-turn cache line, the named predicates of one provider's
files, the Prompts library's terminal kind). A variable that holds no provider — a terminal's kind, a shell, the
app-server's limit id, a model name's parts, a recording's `type` — is excluded by name (`NOT_A_SOURCE`), and the
test asks that each excluded name still exists. A new comparison fails with its file and its line, also in an
allowed file. Since 2.1 the comparison count walks the registry's own folder, `src/adapters/`, too, and allows none
there: a function of the registry asks a field of the adapter, never the id. The two other tests skip that folder,
where the names and the URLs are written once.

## Translating

Every text Token Pace shows goes through one seam, `t()` in `src/i18n.ts`, and the English message is
the key. The languages are listed once, in `src/languages.ts` (`LANGUAGES`: the id, the `Intl` locale,
the native name and the flag, in the picker's order), and every file of a language is named after its
id — seven files per language, and a translation touches no other (while the English changes, an
eighth: its pending list, [below](#changing-the-english-the-re-key-ledger-110)):

* `l10n/parts/<part>.<id>.json` — the runtime translations in four parts, `dashboard`, `host`, `model`
  and `text`, each with exactly the keys of the German part of the same name. The parts follow the
  areas of the code, so two changes that add strings to different areas never touch one file; a key
  that stands in two parts has the same translation in both.
* `l10n/bundle.l10n.<id>.json` — what the extension reads, generated from the parts by
  `node scripts/merge-l10n.mjs` (keys sorted, two different translations of one key refused);
  `--check` fails while a bundle differs from its parts.
* `package.nls.<id>.json` — the manifest's words: every key of `package.nls.json`, in its order. VS Code
  reads it when it starts, for its own display language.
* `l10n/nls-sources/<id>.json` — the freshness record: for every manifest key, the first 16 hex digits
  of the SHA-256 of the English it was translated from, written by `node scripts/nls-sources.mjs <id>`
  once the translation is done. `node scripts/nls-sources.mjs --check` names every language and key
  whose English changed since. A runtime string needs no record: its key is its English, so a changed
  sentence is a new key that every language lacks.

Since 1.13 an entry may carry three more fields, and exactly Arabic, Hebrew and Persian do — a test holds it:
`dir: 'rtl'` (`languageDir` gives the page's direction and the direction of the marks on VS Code's surfaces; an entry
without it is left to right), `digits: 'latn'` and `calendar: 'gregory'` (`intlTag` adds `-u-ca-gregory-nu-latn` to the
`Intl` tag, so that the three print the digits 0–9 and Gregorian dates under any ICU, chosen or under `auto`).

A language's own gates — the ones a translation runs before it is merged; the whole suite runs once
all of them are in:

```bash
node build.mjs
node build.mjs --tests && CI=true TZ=UTC LANG=en_US.UTF-8 HOME=$(mktemp -d) node --test \
  out-test/l10n.languages.test.js out-test/nls.test.js out-test/languages.test.js out-test/i18n.test.js \
  out-test/i18n.model.test.js out-test/i18n.text.test.js out-test/dashboard.test.js
node scripts/check-privacy.mjs
node scripts/merge-l10n.mjs --check    # every bundle equals its parts
node scripts/nls-sources.mjs --check   # every manifest translation matches today's English
node scripts/l10n-rekey.mjs --check    # every entry of the re-key ledger applied to every language (1.10)
```

`test/l10n.languages.test.ts` holds every language on disk to the same seventeen rules, T1–T17: the
keys, the parts, the placeholders, the marks (`~`, `⚠`, `≈`, `–`, `%`, `×`, `→`, `·`), the code
(backtick spans, setting ids, codicons, command targets, links, fences, JSON examples), the page's words
(no markup character), the tone (no exclamation mark), the tables, no English left (proper names and
code excepted — the list `SAME_IN_EVERY_LANGUAGE` in the test, each word with its reason), the registry,
the English quotes (the keep-warm consent's terms passage and line stay word for word), the freshness
and the heat map's weekday words — the thirteen of 1.9 — and, since 1.10, T14 for the pending lists
([below](#changing-the-english-the-re-key-ledger-110)) and T15 for the bar's own examples:
every example a setting of the status bar quotes (`CC 5h 25% · resets 2h14m`, `Σ 3.1M · today`) is what
that language's bar prints for the fixture the test and the brief document — its words, its decimals, its
weekday and its 12-hour clock —, the English's included (since 2.1.2 under CLDR 48 or later only: `Intl` prints the
weekday and the day period from the runtime's CLDR, and Node 22 builds with ICU 77, CLDR 47, write Vietnamese `Th 2`
for `Thứ 2` and Persian `قبل‌ازظهر` for `ق.ظ.`; there a language whose examples differ is skipped with the reason and the
difference printed, and so are the weekday forms the languages page names and the six languages' reset part —
`test/helpers/cldr.ts`; VS Code 1.136 to 1.140 run ICU 78.2, CLDR 48) —, since 1.13, T16 for the direction: no bidi control
in a value, no digit of another script, no Arabic presentation form, a placeholder only as `{n}` with ASCII digits —
and, since 1.14, T17 for the wraps: a value whose English is hard-wrapped keeps its number of lines, each at most 100
characters (`HARD_WRAP_MAX`, counted in grapheme clusters), a paragraph value or a manifest value with a line break
inside a paragraph keeps its number of lines, and a value whose English is one line stays one line.
Every rule also runs once against a synthetic
language in a temporary directory — the German under another id, and the English with every word turned
into 語 (since 1.11 also into शुक्र, under `hi`, and since 1.13 into كلمة with every `→` turned `←`, under `ar`) —
broken in the one way the rule exists to catch (T15,
which reads the bar under the id's own locale, against the English and a copy of the Czech files instead). `test/nls.test.ts` holds every manifest translation to the
manifest's structure. The brief a translation works from is `l10n/TRANSLATING.md`. Nothing of this
ships but the bundles and the `package.nls*.json` files: `.vscodeignore` keeps `l10n/parts/`,
`l10n/nls-sources/` and the brief out of the package — and, since 1.10, `l10n/rekey.json`,
`l10n/rekey-base.json` and `l10n/pending/`.

While translations are being made, the English is frozen: a changed runtime text changes its key and
fails every language's T1 at once, and a changed manifest sentence, which keeps its key, is what the
freshness record catches. A new language is a registry entry and its files; the tests, the picker
(which offers every language whose bundle is on disk) and the dashboard harness (a `main-<id>` page in
both themes at 260 and 420 px) pick it up by themselves. What the reader sees of all this is in
[Languages](languages.md).

### Changing the English: the re-key ledger (1.10)

A runtime string's key is its English, so a changed sentence is a new key that every language lacks, and
twelve languages fail T1 and T2 at once. 1.9 therefore froze the English while its languages were
translated. In 1.10 the English changes while the code is written, and each change is recorded where the
languages' files can follow it at once:

* `l10n/rekey.json` — the ledger: `{ "v": 1, "base": "<sha>", "entries": [ … ] }`, append-only, one entry
  per change in the order made, numbered from 1 (`n`), each naming the package that made it (`by`) and
  why (`why`). One entry per line keeps a diff readable. A `why` never holds `; ` — the script joins the
  reasons of one key with it and splits on it again —, and `--check` refuses one.
* `l10n/rekey-base.json` — the tree the ledger starts from (1.10's was `e72057a`, the 1.9.0 release: 1123
  `t()` keys, 295 manifest keys; 1.11's was `b89ff43`, the 1.10.0 release: 1197 and 297; 1.12's was `d39c2df`, the
  1.11.0 release: 1240 and 309; 1.13's was `a09a405`, the 1.12.0 release: 1303 and 331; 1.14's was `c036c7c`, the 1.13.0
  release: 1306 and 334; 1.15's was `1339323`, the 1.14.0 release: 1316 and 334; 2.0's was `45475e5`, the 1.15.0
  release: 1325 and 334; 2.1's is `386c50c`, the 2.0.0 release: 1342 and 338): every `t()` key
  with the German parts it stands in, and the first 16 hex digits of the SHA-256 of every `package.nls.json`
  value.
* `l10n/pending/<id>.json` — per language beyond English and German: how many entries are applied to its
  files (`applied`) and what is left to do — each bundle key with the parts it is listed for and its
  state (`translate` while a listed part lacks it, `review` once every listed part holds a value carried
  over or kept), and each manifest key with its state.

An entry has `n`, `by`, `kind` and `why`, and exactly the fields of its kind:

| Kind | Fields | What `scripts/l10n-rekey.mjs` does in each language |
|---|---|---|
| `add` | `part`, `key` | nothing written; the key listed `translate` for that part |
| `reword` | `part`, `old`, `key`, `carry` | `carry: true` — the old translation still says what the new English says, a grammar fix, say —: the old key's value moved to the new key, listed `review`; `carry: false`: the old key taken out, the new one listed `translate`. A reworded key that was pending stays pending under its new key |
| `remove` | `part`, `old` | the key taken out of the part and off the list |
| `copy` | `from`, `part`, `key` | a key a second part now uses too: the language's value copied from `from` (so `merge-l10n.mjs` sees one translation in two parts), and listed for `part` when it is listed for `from` |
| `review` | `part`, `key` | the English is unchanged but its use narrowed: listed `review`, the value stays |
| `nls-add` | `key` | put into `package.nls.<id>.json` at the English file's position, with the English value, listed `translate` |
| `nls-reword` | `key` | the value stays, listed `review` |
| `nls-remove` | `key` | taken out of the manifest, the freshness record and the list |

German is never in the ledger's hands: the package that changes the English writes the German parts and
`package.nls.de.json` itself, as every package since 1.2 — then `node scripts/merge-l10n.mjs`, for a
manifest change `node scripts/nls-sources.mjs de`, appends its entries and runs
`node scripts/l10n-rekey.mjs`; the edits of the twelve languages' files that follow are part of its commit.

```bash
node scripts/l10n-rekey.mjs                 # applies every entry after each language's cursor, then merges the bundles
node scripts/l10n-rekey.mjs --check         # every entry well-formed and applied; no list for German, none for English;
                                            # after the join (PENDING_ALLOWED false) no list at all — --strict asks that earlier
node scripts/l10n-rekey.mjs --print <id>    # a language's work list: key, part, state, English, German, the value it holds, why
node scripts/l10n-rekey.mjs --start <sha>   # a new ledger at the tree as it is — refused while a language has work pending
```

A second run changes no byte. A key listed `translate` is absent from the language's parts and bundle, so
`t()` falls back to the English — on the build branch only —, and a pending manifest key holds the English
value: nothing is invented. A language without a pending list has done everything the ledger asks:
`--start` writes a list at cursor 0 for every language, and the language's own package works it through,
records its manifest and deletes the list. The next version's first change of the English starts a new
ledger. `--start` writes the new base and an empty ledger: the entries of the version before are not
carried over — each is applied, no list of theirs is left, and they stay in the history (1.10's 115 at
`b89ff43`, 1.11's 67 at `d39c2df`, 1.12's 121 at `a09a405`, 1.13's 11 at `c036c7c`, 1.14's 67 at `1339323`, 1.15's 25
at `45475e5`, 2.0's 43 at `386c50c`). 1.11's ledger started at `b89ff43`, before its first English change; 1.12's
at `d39c2df` (`node scripts/l10n-rekey.mjs --start d39c2df`), with a list at cursor 0 for each of the twenty-four
languages beyond English and German — every one has its files since 1.11. It holds 121 entries: the code packages'
English changes, each with its German, until the English was frozen; the twenty-four languages then worked through
their lists in four packages of six, and at the join `PENDING_ALLOWED` went back to false and
`node scripts/nls-sources.mjs --check --strict` became the gate again. 1.13's ledger started at the 1.12.0 release
(`node scripts/l10n-rekey.mjs --start a09a405`: 1303 `t()` keys, 331 manifest keys) with a list at cursor 0 for each of
the twenty-four, and `PENDING_ALLOWED` was true again until 1.13's join. It holds 11 entries — the three new language
names and native names, the settings' count of translated languages, and four settings' and one message's wording —,
which the twenty-four worked through in one package; at the join `PENDING_ALLOWED` went back to false, with no list
left. The three languages 1.13 adds — Arabic, Hebrew and Persian — are never on it: they have no file before their
packages write them whole from the frozen English, and `--start` passes over a language without files. Four tests read
the live ledger's figures until then — the kept-names guard's seventeen notification texts, the 1.12.0 notes' base
and count, the languages page's count and this page's own — and hold literals of history since
(`NOTIFY_TEXT_KEYS_1_12`, 121 entries on base `d39c2df`).

1.14's ledger started at the 1.13.0 release (`node scripts/l10n-rekey.mjs --start c036c7c`: 1306 `t()` keys, 334 manifest
keys) with a list at cursor 0 for each of the twenty-seven languages beyond English and German — Arabic, Hebrew and
Persian among them for the first time: a language of 1.13 has its files since 1.13's join, so the ledger reaches it from
1.14 on —, and `PENDING_ALLOWED` was true again until 1.14's join. Two tests had read the live ledger's figures until
then — the 1.13.0 notes' base and count, the languages page's count and this page's own — and held literals of history
since (11 entries on base `a09a405`); the ledger's own test pins each base's counts, `c036c7c`'s among them. Its first
nine entries change no English: they are `review` entries that put nine consent paragraphs on every list, the ones that
languages of 1.9 and 1.11 wrapped otherwise than the English — T17 holds the wraps from 1.14 on (below), a listed key was
exempt from it while it was listed, and at the join every value is held. The ledger closed at 67 entries when the English
was frozen — the clock stamps and the reset of a full window to read again, the bar's two settings sentences and the two
attribution sentences reworded, the list separator, the project words and the Copy Usage Summary message with project
labels —, which the twenty-seven worked through in one package; at the join `PENDING_ALLOWED` went back to false, with no
list left, and `node scripts/nls-sources.mjs --check --strict` is the gate again. 1.13's 11 entries stay in the history
at `c036c7c`.

1.15's ledger started at the 1.14.0 release (`node scripts/l10n-rekey.mjs --start 1339323`: 1316 `t()` keys, 334 manifest
keys) with a list at cursor 0 for each of the twenty-seven languages beyond English and German, and `PENDING_ALLOWED`
was true again until 1.15's join. Two tests had read the live ledger's figures and the live version constants until
that `--start 1339323` — the 1.14.0 notes' and the 1.14 pages' — and hold literals of history since: `RELEASED_1_14` in `test/docs.test.ts` (67
entries on base `c036c7c`, `STATE_VERSION` 9, `EXPORT_SCHEMA_VERSION` 5, `AGENT_TABLES_REVISION` 10); the ledger's own
test pins `1339323`'s counts. Its first six entries change no English: they are `review` entries that put the six keys
with a reset clock of the bar, the Quick Pick and the notifications on every list, so that French, Brazilian Portuguese,
Italian, Polish, Dutch and Vietnamese — `RESET_FORM_LANGUAGES_1_15` in the frame — write one form before a reset clock,
a label or brackets, where they wrote a preposition that takes a clock hour only; every other language keeps its own
form. The ledger closed at 25 entries when the English was frozen — those six, the five clocks that may now hold a
weekday or a date to read again (the measuring line's two, the prompt cache's two expiries, the local estimate's
first hour), the Quick Pick's four project rows, the three attribution sentences reworded, and the quota source's
words: the card's sentence under `auto` and under `cache`, the question and the message of *Fetch Quota Now* and
*Switch to poll*, the card's two sentences reworded once more before the freeze into the label form *Source of this
figure: {0}.* —, which the twenty-seven worked through in one package; at the join `PENDING_ALLOWED` went back to
false, 25 entries since `1339323` and no list left, and `node scripts/nls-sources.mjs --check --strict` is the gate
again. The 1.15.0 notes' test holds the literals of 1.15 (`RELEASED_1_15`: 25 entries, `STATE_VERSION` 9,
`EXPORT_SCHEMA_VERSION` 5, `AGENT_TABLES_REVISION` 10) and reads no live figure. 1.14's 67 entries stay in the history at `1339323`.

2.0's ledger started at the 1.15.0 release (`node scripts/l10n-rekey.mjs --start 45475e5`: 1325 `t()` keys — 285 in the
dashboard part, 221 in host, 497 in model, 411 in text, a key in several parts counted in each —, 334 manifest keys)
with a list at cursor 0 for each of the twenty-seven languages beyond English and German, and `PENDING_ALLOWED` was true
again until 2.0's join. The 1.15 pages' test had compared their 1.15 figures with the repository while the ledger was
1.15's — its count, no list on disk, the frame's switch, the clock lists, `FIGURE_LABEL_KEYS` and the export's schema —;
since that `--start 45475e5` it holds them as literals of 1.15.0. The ledger's own test pins `45475e5`'s counts. From
2.0 on `node scripts/l10n-rekey.mjs --check` reads the frame's `PENDING_ALLOWED` line as the join test does: while it is
true a list on disk is the build branch's normal state, and once the join has set it false a list left on disk is a
problem — the check exits 1 and names each one (`--strict` asks the same while it is still true); the release build
keeps its own check that `l10n/pending` is gone. The packages that change the English or the German append the entries,
numbered from 1. 1.15's 25 entries stay in the history at `45475e5`. The ledger closed at 43 entries when the English
was frozen — *all providers*, the two sentences that name the three directory settings, the Gemini CLI card's
sentence and its retention sentence, the cache note, the long-context lines, the digest's three-provider sentence,
the folded price footnote, the Data quality lines of the Gemini CLI reader, the Requests and Cache hit explanations
told per provider, the Projects note's *session data*, and seventeen settings sentences (the store name and
description among them) —, which the twenty-seven worked through in one package, 40 keys and 1080 values; at the
join `PENDING_ALLOWED` went back to false, 43 entries since `45475e5` and no list left, `l10n-rekey --check` exits 1
for a list left on disk, and `node scripts/nls-sources.mjs --check --strict` is the gate again. The 2.0.0 notes' test
holds the literals of 2.0 (`RELEASED_2_0`: 43 entries, `STATE_VERSION` 9, `EXPORT_SCHEMA_VERSION` 6,
`AGENT_TABLES_REVISION` 10) and reads no live figure, as `RELEASED_1_15` holds 1.15.0's.

2.1's ledger started at the 2.0.0 release (`node scripts/l10n-rekey.mjs --start 386c50c`: 1342 `t()` keys — 285 in the
dashboard part, 221 in host, 513 in model, 412 in text, a key in several parts counted in each —, 338 manifest keys)
with a list at cursor 0 for each of the twenty-seven languages beyond English and German, and `PENDING_ALLOWED` was true
again until 2.1's join. 2.0's 43 entries stay in the history at `386c50c` (base `45475e5`). No test read 2.0's live
ledger: the 2.0.0 notes' test and the 2.0 pages' test hold `RELEASED_2_0` since they were written, so the `--start`
silenced no check; the ledger's own test pins `386c50c`'s counts. 2.1 changes no manifest key, so no `nls-*` entry
stands in its ledger and no language's manifest translation changes; the packages that change the English or the
German append the entries, numbered from 1. The ledger closed at 4 entries when the English was frozen — *Clear Stored
Data…*'s warning reworded to its first sentence (*The token snapshot is rebuilt from the transcript files that are still
on disk.*, translated anew), Claude Code's and Gemini CLI's lines after it, and the quota invitation's one-way sentence
—, which the twenty-seven worked through in one package, 4 keys and 108 values; beside them the same package wrote
seven settled values in Arabic and Hebrew, outside the ledger, which the brief listed with their old and new words
([Languages](languages.md#how-the-translations-were-made)). At the join `PENDING_ALLOWED` went back to false, 4 entries
since `386c50c` and no list left, `l10n-rekey --check` exits 1 for a list left on disk, and
`node scripts/nls-sources.mjs --check --strict` is the gate again. The 2.1.0 notes' test holds the literals of 2.1
(`RELEASED_2_1`: 4 entries, `STATE_VERSION` 9, `EXPORT_SCHEMA_VERSION` 6, `AGENT_TABLES_REVISION` 10) and reads no live
figure, as `RELEASED_2_0` holds 2.0.0's.

2.1.2 continues 2.1's ledger rather than starting one: a patch adds two sentences — *Clear Stored Data…*'s warning in a
window that does not read, and *Fetch Quota Now*'s message for a list of quota sources without `poll` —, the ledger's
n=5 and n=6. A language without a list has done everything, so `l10n-rekey.mjs` passes it over; each of the
twenty-seven got a list at cursor 4 (`{ "v": 1, "applied": 4, "bundle": {}, "nls": {} }`) before the script applied the
two entries, and `PENDING_ALLOWED` was true again until 2.1.2's join. The twenty-seven worked the two entries through in
one package; at the join `PENDING_ALLOWED` went back to false, 6 entries since `386c50c` and no list left, and a test
holds both sentences in every language: the command named by the language's own title, `VS Code` kept, `{0}` once.

**The product names of 2.0.** *Gemini CLI* and *Gemini* stand in `SAME_IN_EVERY_LANGUAGE` beside *Claude Code* and
*Codex*, so T9 takes them out of a text as it takes the other names. That alone would let a translated name pass, so
the join added a test of its own: `PRODUCT_NAMES_2_0` lists the 23 keys whose English writes the third provider — 11
`t()` keys of `src/adapters/index.ts`, `src/viewModel.ts` and `src/extension.ts` and 12 manifest keys —, a scan of the
extracted keys and `package.nls.json` holds the list complete, and every language on disk writes each name whole at
least as often as the English (a hyphen of a compound or a particle beside it counts; *GeminiCLI*, *Gemini-CLI* or a
declined *Geminis* does not), the store name equal to the English in all twenty-eight. T10's own product-name clause
covers `displayName` and `command.category` only (`PRODUCT_NAME_NLS_KEYS`); it is this test, not T10, that holds
*Gemini CLI* in the other values.

**The product names of 2.1.** `PRODUCT_NAMES_2_1` is 2.0's 23 keys and 2.1's two lines of *Clear Stored Data…* that name
a program — the ledger's second entry with *Claude Code*, its third with *Gemini CLI* —: 13 `t()` keys and 12 manifest
keys, each language holding every name at least as often as the English (`PRODUCT_NAMES_2_0` stays as 2.0 left it, 11
and 12). The scan for completeness still looks for *Gemini*; a row that names *Claude Code* alone is held to its key
instead — a `t()` key whose English writes *Claude Code* once and no *Gemini* —, since a key is no product-name key for
naming Claude Code by that alone. At the join a test reads the settled bracket form of the two Arabic and two Hebrew
Data quality lines through the page's own glue rules — `LABEL_GLUE_RE` and `BRACKET_GLUE_RE`, read from
`src/webview/main.ts`, with `1,234` for `{0}` —: either form keeps the figure with its words on the page (a bare figure
after a word neither), and the brief's table pins the settled values, so a return to the old second colon fails the
frame although the glue would take it. The frame file holds 554 tests at the join.

While lists exist (`PENDING_ALLOWED` in `test/l10n.languages.test.ts` is true), the frame reads them: T1
and T2 let a key listed `translate` be absent, a manifest key on a list stays out of the rules that
compare a value with today's English (T3, T4, T5, T7, T9 and the manifest checks of `test/nls.test.ts`),
and `node scripts/nls-sources.mjs --check` reports it as pending, not stale. **T14** holds the lists
themselves: their keys in today's English and in the German parts they name, the ledger applied to its
end, none for German. The ledger's own test replays the entries on the base and asks for today's German
parts, `t()` keys and manifest — so an English change without its entry fails, in the package that made
it. T9, for its part, lets a `×` or `÷` between two Latin words end a run of English (`scope × period ×
unit` in a Chinese sentence).

1.10's order: the code packages change the English, each change with its German and its entries; the
English is frozen again after the second review, and the twelve language packages start from that commit
— each owns its seven files and its list, and runs `node scripts/nls-sources.mjs --check --strict <id>`
(every manifest key of its own, pending or not) before it is merged. At the join `PENDING_ALLOWED` is
false: no list may be left (T14), every rule holds every key again, and
`node scripts/nls-sources.mjs --check --strict` is the gate from then on.

### Two kinds of language work, and the frame for twenty-four languages (1.11)

From 1.11 a language is made in one of two ways. A language new to the registry is a **whole
translation** from the frozen English, the German beside it: its package writes the four parts and the
manifest translation at once and generates the bundle and the record — never a pending list, since
`scripts/l10n-rekey.mjs` passes over a language with no file on disk, so the ledger never reaches it. A
language that exists **works through its pending list** as above. The brief has a section for each
("1.11: a new language, whole", "1.11: your pending list").

The frame was taught the twelve new languages before any of them was written, each rule once, for every
language. `NON_LATIN` names every language of another script: Ukrainian, Greek and Hindi joined
Japanese, Korean, Chinese and Russian, while Vietnamese is written in Latin letters and held by the Latin
rule. T13 counts grapheme clusters (`Intl.Segmenter`), the characters a reader sees, where it counted
code points — a Hindi weekday such as `शुक्र` is two on the screen and five code points; for every
language of 1.10 the two counts are equal. `”` may open a quotation (Swedish and Finnish). T4 counts the
marks of the NFC form, in which the Greek ano teleia is the separator `·`, and names it. T10 lets a
language name the ledger has just added be missing while it is pending, and a name equal to the English
stand only where `LANGUAGE_NAME_AS_ENGLISH` says the language writes it so (German *Hindi*). A third
synthetic language — the English with every word turned into शुक्र, under `hi` — runs every rule.

In 1.12 the frame learned three things before a single 1.12 text was written, and three more while the languages
were made. T9 takes the names those texts carry
out of a text as it takes the product names (`NAMES_OF_1_12` in `SAME_IN_EVERY_LANGUAGE`: `CLAUDE_CODE_OAUTH_TOKEN`,
`Secret Service`, `secret-tool`, the notification channels' services and the protocols `SMTP` and `STARTTLS`), and a
name of several words also where a line break splits it ("Claude" at a line's end and "Code" at the next line's start
are the name Claude Code, not the name Claude and the English word Code). `SESSION_NAME_KEYS` lists the `t()` keys
whose placeholder receives a session's name — the full name ("Session Tue 14:20 · 9d0eb37a") or the short one ("Tue
14:20 · 9d0eb37a") —, where a translation must mind gender and case in a way no rule can judge: a test scans every
`t()` call of `src/` with the TypeScript parser for the expressions that carry a name (`SESSION_NAME_CARRIERS`) and
asks for exactly the listed keys, pins the calls that make a name (`SESSION_NAME_SOURCES`), and holds the brief's
section "Session names and product names in placeholders" to the list. While the languages were made:
`FIELD_IDS_OF_A_KEY` — a key that names a setting's fields by their ids keeps them in English (`host`, `user`, `from`
and `to` of the e-mail channel's setup check), and T9 takes them out of that key and its value alone, beside
`SAME_IN_EVERY_LANGUAGE` and `ADDED_AT_THE_JOIN`, which take a name out of every text; the kept-names guard — every
name of `NAMES_OF_1_12` and the word `security` (macOS's tool) stand in a value at least as often as in its key,
repeated perhaps, never translated or dropped, and the seventeen notification texts carry no `*`, `_`, `~` or
backtick their English lacks, since they go to chat services as they are; and the session-name scan over the page's
own `tr()` calls too (`src/webview/main.ts` has its own `tr`), with `SESSION_NAME_PAGE_FIELDS`, the fields a session's
name travels in on the page.

In 1.13 the frame learned right to left before a single Arabic, Hebrew or Persian value was written, each rule once, for
every language. **T16** holds the direction: no bidi control (U+061C, U+200E, U+200F, U+202A–U+202E, U+2066–U+2069) in a
value — the isolates are the code's, never a translation's —, no decimal digit but `0–9`, no Arabic presentation form,
and a placeholder only as `{n}` with ASCII digits (never `}0{` typed in visual order, never `{٠}`); ZWNJ and ZWJ, which
Persian writes inside words, may stand. `NON_LATIN` gains `ar`, `he` and `fa` (`NEW_IN_1_13` beside the registry until
it has them). **The arrow rule**: T4 counts `→` and `←` as one mark in a language `RTL_LANGUAGES` names — read from the
registry's `languageDir`, never a list of the frame's own —, since a right-to-left reader reads a range from the right
and the arrow that points on there is `←`. A fourth synthetic language, the English with every word turned into كلمة and
every `→` into `←` under `ar`, runs every rule; its texts are `pseudoRtlBundle()` of `test/helpers/nls.ts`, which the
isolate test and the harness install where no right-to-left translation exists yet, made with the frame's own pattern
(`protectedPattern`, from the names the helper reads out of the frame's source — a test holds the two equal).
`RESET_CLOCK_KEYS` lists the `t()` keys whose placeholder receives a reset clock that may carry a weekday (`14:20`
today, `Thu 14:20` beyond) — where a translation needs a form that reads with both, a label rather than a clock-only
preposition such as German *um*: a scan of every `t()` and `tr()` call follows `resetClock` and `formatReset`'s absolute
and `both` forms through variables, local functions, fields and wrapper calls into the arguments, asks for exactly the
listed keys (the one excepted key with its reason, `RESET_CLOCK_EXCEPTED`) and pins the two functions' calls
(`RESET_CLOCK_SOURCES`); the brief names every key. `FIELD_IDS_OF_A_KEY` is empty since 1.13: the e-mail setup check
writes its field ids as code (`` `host` ``, `` `user` ``, `` `from` ``, `` `to` ``), which T9 takes out as it takes every code
span, and T5 holds each backtick span in every value — the declaration and its guard stay, the guard's cases on a
synthetic key. At the join the frame needed no new exception: no list of names, no language name and no T16 exception
was added for the three.

In 1.14 the frame learned two things before a single 1.14 text was written. **T17** holds the hard wraps the brief has
asked for since 1.12 — a line break where the English has one —, which no test held: a runtime value whose English holds a
line break and every English line at most `HARD_WRAP_MAX` (100) characters has as many lines as the English, each at most
100 characters, counted in grapheme clusters as T13 counts; a paragraph value (the Keychain paragraph, whose English lines
reach 236) and a manifest value with a line break inside a paragraph (the six JSON examples, the walkthrough's list of
links) have as many lines as the English. German missed it in three values, re-wrapped with the rule (two of them a little
shorter: their words did not fit in the English's lines of 100); Arabic, Hebrew and Persian keep every count; languages of
1.9 and 1.11 wrap nine consent paragraphs otherwise, and those stand on every list for review (the ledger, above).
`CLOCK_STAMP_KEYS` lists the `t()` and `tr()` keys whose placeholder receives a clock stamp (`clockStamp`: `14:20` today,
`2026-09-26 14:20` another day) — the reset-clock rule for a slot that may hold a date. The reset-clock scan is one scan
with a spec per kind of clock since then (`CLOCK_SCAN`): the stamp's follows agentTreeBuild's `stamp` wrapper, a clock passed
into a local function's parameter (the agent hook's sentence) and a function passed as an argument that returns one (the run
record's `or(…)`), the view model's `startClock` and `lastClock` fields, and names the two fields it does not follow with
where their value goes (`CLOCK_STAMP_FIELDS`: a details row's `value`, a record's `start`, never a placeholder); it asks
for exactly the listed keys (`CLOCK_STAMP_EXCEPTED` for a found slot that is none — empty) and pins the calls
(`CLOCK_STAMP_SOURCES`, the keep-warm host's two English log lines among them). Following a parameter changed none of the
reset-clock slots. The brief names every key ("1.14: clock stamps"). The scan also follows a field that holds a function
returning a clock, whose call is one: the quota explanation's input, whose `resetClock` writes the reset a full window waits
for with its weekday a day or more ahead and whose `stamp` the day of a stated reset that has passed — the explanation's two
"until the reset at {1}" keys stand in `RESET_CLOCK_KEYS`, the passed reset's in `CLOCK_STAMP_KEYS`.

By 1.14's join `CLOCK_STAMP_KEYS` held 38 slots in 36 keys — the Quick Pick's `Last activity: {0}` among them, a
project's newest line —, and the frame had learned two lists more. `PROJECT_LABEL_KEYS` lists the keys whose
placeholder receives a project's label — `Project {0}: {1}`, `Top project {0}: {1}` and `project filter: {0}` —, found
by a scan of the fields that carry one (`PROJECT_LABEL_BY_FIELD`) and of the calls (`PROJECT_LABEL_SOURCES`); the brief
says that such a slot holds a folder's name as written or `p:8f31c0a4e2b1`, never translated or inflected, and that the
text around it must read with both. And no shown list is joined with a literal `, ` any more: a static test finds
`.join(', ')` in `src/` only where `LIST_JOIN_ALLOWED` names the file and why — the diagnostics report's English data —,
and every other list goes through `listOf`, the language's `{0}, {1}` applied pair by pair, which T16 holds free of a
direction mark. At the join T1–T17 held every key of the twenty-eight languages on disk with no new exception.

In 1.15 the clock lists grew. `RESET_CLOCK_KEYS` holds 13 slots in 12 keys, one excepted — the measuring line's two
keys joined it, the end of its phase written by `resetClock` with the weekday a day or more ahead —, and
`CLOCK_STAMP_KEYS` 41 slots in 39 keys — the prompt cache's two expiries and the local estimate's first hour, written
by `clockStamp` —; for the expiries the scan learned to follow a function passed as an argument into an imported
function's parameter (the prompt cache's `stamp`), and `CLOCK_STAMP_SOURCES` counts the calls in `src/statusText.ts`
and `src/promptCache.ts` too. Two tests came with the join. `RESET_FORM_PREPOSITIONS_1_15` names, for each language of
`RESET_FORM_LANGUAGES_1_15`, the prepositions that take a clock hour only and that it wrote before a reset clock (`à`;
`às`, `as`; `alle`, `alla`; `o`; `om`; `lúc`): no value of a `RESET_CLOCK_KEYS` slot writes one right before the slot,
which opens its value or follows a colon or a bracket, and the bar two days before its reset prints the label each
language chose — not a rule over the other twenty-one, whose prepositions no pattern judges. `QUOTA_SOURCE_LITERALS_1_15`
holds the quota source's five texts (the card's two sentences, the question, the message under `cache`, *Switch to
poll*) to the English's count of `tokenPace.quotaSource`, `auto`, `cache` and `poll` in every language — a value is
never translated, whatever quotation marks surround it. At the join T1–T17 held every key of the twenty-eight languages
on disk with no list extension and no new exception.

The page's glue learned two rules in 1.15 (`src/webview/main.ts`, held by `test/dashboard.test.ts`).
`FIGURE_NOUN_GLUE_RE` makes the space between a figure and the next word a no-break space in every language, after
the label and bracket joins of 1.14 and on the drawn text only; a figure is a run without a letter, so an identifier
that ends in a digit keeps its space. `FIGURE_LABEL_KEYS` lists the page's texts whose figure follows its name without
a colon — 18 `[key, placeholder]` rows over 14 texts, each with its reason —, and `tr()` makes the space before a
listed placeholder a no-break space in whatever language the template is, before the arguments are filled in. A list,
not a class rule (an uppercase word before a figure would glue a sentence's words too): the Records' *Peak day* is not
on it, since glued to its date the name tore inside its word in a narrow card. The dashboard harness holds every such
pair on one line at the narrowest sidebar, on 677 probe files since 1.15's join — 693 since 2.0's, 702 since 2.1's.

## The price table

`src/prices.ts` is the price table: per model a list of dated rules, newest first — `from`, an optional
`until`, the rates and a `source` naming the page the rule was read from, one of the hosts of
`PRICE_SOURCE_PAGES`. `PRICES_AS_OF` is the day the table was checked whole, `PRICES_FIRST_READ` the day most rows begin on, `LEGACY_CHECKED` the earlier check
of the Claude 4.x and 3.x rows, `OPUS_5_5_CHECKED` the day of the Claude Opus 5.5 row; `PRICES_CHECKED_LATER`
lists the rows read after `PRICES_AS_OF`, and the dashboard's footnote, the tooltips' price line and the JSON
export's `pricing` print them from there. `test/prices.test.ts` holds the table's hygiene — every rule dated,
sourced and newest first, a model's rules meeting without a gap or an overlap, a rule closed without a
successor only when `CLOSED_ON_PURPOSE` names it with a comment, every source a known host —, and
`test/docs.test.ts` holds the days of [The “API cost” column](cost.md) to the constants, written by one
formatter, and the README to no price date at all. **A re-check of the table, or a new row, is a CHANGELOG
line**: the CHANGELOG is the table's ledger. A re-check that finds every rate unchanged moves `PRICES_AS_OF` and no rule's
`from`: moving those would mark months of usage `approximate`. Change the constant or the rule in `src/prices.ts` and the
sentence in `docs/cost.md`, and say so under the next version; no other page carries a date of the table.

## Performance

The dashboard is a webview: everything it draws reaches it as a message, which the editor serialises
and the page takes in. The host therefore sends the page what it draws, and nothing else:

* **One section at a time.** After the first whole page, a push carries the fields of one section — of
  a section whose fields changed and that the page shows (`SECTION_FIELDS`, `shownSections` in
  `src/dashboard.ts`); the Agents section at most every two seconds (`SECTION_MIN_INTERVAL_MS`), a
  reader's own click on it at once; since 2.1.3 the heatmap at most once a minute, a switch of its metric, the provider
  or a chip at once, and a large agent tree a millisecond per 200 characters of its fragment when that is longer
  (`sectionIntervalOf`). The rule: a section names among its fields everything its renderer
  reads, so its fragment carries what it was built from whatever order the fragments arrive in — the quota,
  cost-column and Projects sections learned it in 2.0's real-window acceptance (`provider`, `pricing`,
  `projectFilter`). Since 2.1 a unit test (`test/sectionFields.test.ts`) derives what each section renderer
  reads — through every helper it calls — and fails when `SECTION_FIELDS` does not list it; `tools` and
  `sessions` are its two documented exceptions, and a replay of eight host-side changes holds the fragment
  path to a whole render (`test/dashboard.test.ts`, every section but Prompts, which keeps the reader's open
  fields across a push by its own path). The scan reads `src/webview/main.ts` as text — comments removed, the
  contents of every string emptied, so a word of a sentence is never read as a call —, follows each of the 23
  renderers through every function it calls or passes as a value unless a name of its own shadows it, and counts
  `vm.<field>`, `vm.ui.<field>` and the one alias of the reader's page state, `const ui = vm.ui || {}`; a
  `ui.<field>` is satisfied by `ui` or by that field. The shared wrappers that draw every section have rules of
  their own — every section that may carry the project filter's note lists `projectFilterIgnoredBy`, the Claude
  Code–only sections list `provider` and `claudeOnly`, the accent's `provider` is always pushed —, no renderer may
  reach the click handler or a host-only field, and the live tick reads none. The two exceptions are rows with a
  condition the test checks: `tools` and `sessions` call `columnWords()` for its usage, request or share words, so
  they need no `pricing` while neither draws its cost word. The forms of reading the model the scan cannot follow
  are forbidden by name — a computed read `vm[…]`, `vm?.…`, a destructuring of the model, an alias of the whole
  model, the model passed to a function not listed —; two it cannot see, a function stored in an object and a name a
  block-level declaration hides, are left to the replay, which catches them only when one of its eight changes (the
  provider switch, the rate multiplier, a custom rate, a project chip, a range chip, a model chip, the cache switch,
  an agent node opened) touches the field read — 8 scenarios × 22 sections, compared as strings.
* **Nothing for a section the page has taken out.** While the provider switch shows Codex, the page
  leaves the Agents and Context sections out, and the host still builds them whole — the agent poll and
  the status bar's `agents` entry read the tree. The fragment that takes each section off the page goes;
  after it no fragment of either is pushed until the switch shows Claude Code again — alone or under
  All —, and then each comes back whole, with the newest data. On the harness's large run (one session
  with a workflow run of 427 agents, both opened), a minute of a running agent under Codex pushed twelve
  Agents fragments of about 37 KB each — 441 KB the page dropped unread; now it pushes none.
* **No second copy of the budgets.** The view model keeps every budget whatever the switch shows
  (`allBudgets`), for the status bar's `budget` entry and the budget alerts; the page draws the rows of
  its view (`budgets`) and never reads the other list, so the whole-page push leaves it out
  (`pagePayload`, `HOST_ONLY_FIELDS`). Under All the two are the same rows: with three budgets
  configured, a whole-page push is 1.6 KB smaller.
* **No figure the clock moves and the page does not draw (2.1.3).** A quota window's verdict carries the gap and the
  ratio between the used and the elapsed share (`points`, `ratio`), its forecast the rate per hour, the rate that would
  last until the reset, the time it runs out, the confidence and the basis — all of them recomputed from the clock at
  every build, none of them read by the page, which draws the verdict's words, the forecast's state, words and end, and
  the elapsed marker. With them the quota section's fragment differed at every build and went whole every five seconds,
  its sparklines with it: after a week of quarter-hour readings 358 KB. The page form of a window
  (`pageQuotas`, `HOST_ONLY_VERDICT_FIELDS`, `HOST_ONLY_FORECAST_FIELDS`) leaves them out and carries the elapsed share
  and the forecast's end to one decimal — a tenth of a percent is 18 seconds of a five-hour window —; the host's view
  model keeps them for the explanation, the text views, the status bar and the alerts. On a synthetic world (400 days
  of usage, 90 days of quota history), an idle hour with the dashboard open pushed 70 KB/s before and 45 KB/s after —
  the countdown and the age still move once a minute, a five-hour window's marker every 18 seconds.
* **No cycle list for the reset history (2.1.3).** The reset history's rows carry the retrospective the host computed,
  and with it every cycle the quota history splits into (`Retro.cycles`) — 908 cycles, 172 KB, after 90 days of five
  windows. The page draws each row's label and words; the text views read the retrospective's `enough` in the host. The
  page form leaves the cycles out (`pageRetro`, `HOST_ONLY_RETRO_FIELDS`): on the same synthetic world a whole-page push
  went from 623 KB to 451 KB, and the history section's fragment from 172 KB to 1.4 KB.
* **The filter bar from its chips' names.** Since 2.1.1 the bar is built from `modelChips` — the Models table's
  names, each once, at most twelve — and not from the table, whose figures move with every reply of a running
  session: each such reply pushed the bar again (about 3–8 KB) and rewrote the custom date fields under a reader
  typing a range. A fragment that does rewrite a section keeps what lives in its body: the focus on the control the
  reader stands on (found again by its element and its `data-*` attributes), the sideways offset of its tables and of
  the heat strip, and a date typed into the bar while the bar draws the same range.
* **Nothing again when the view is shown again.** The view keeps its document while hidden
  (`retainContextWhenHidden`), so since 2.1.1 showing it again pushes only the sections that changed meanwhile —
  in the full test fixture 0 bytes with nothing changed and 1 KB for a new footer, where each show posted the whole
  page (66 KB) and the page redrew it. The page posts `ready` once its script has run: the host answers a ready it
  did not write the document for (VS Code reloaded the webview, its process restarted) with the whole page, and a
  whole page VS Code reports as undelivered makes the next push whole again — such a document used to stay on
  *Loading…* and drop every fragment.
* **One fit per render (2.1.2).** The page measures itself after every render — the chart's labels and bands, the
  scroll hints, the heat map, the agent rows, the guide lines (`applyFits` in `src/webview/main.ts`) — and again when
  a section is opened or closed (1.8 L-6). A render writes `<details open>` for every unfolded section, and the
  browser queues a `toggle` event for each one it creates open; each of those ran every fit over the whole page again.
  The fit now notes each section's state it fitted (`noteFittedOpen`), and a toggle whose section is as that fit saw
  it runs none (`toggleChangedFit`); the reader's click still runs every fit at once, before the event reaches the
  section. Measured in headless Chrome on the harness's default page, both themes, at 420 and 600 px: 17 runs of every
  fit per whole render before (the render's own and 16 toggles), 1 after.
* **A fragment fits its own section (2.1.3).** A fragment rewrote one section's body and then styled and fitted the
  whole page: a footer fragment re-measured every agent row, the chart and every table, and one reply of a running
  session pushes ten fragments. `renderSection` now styles only the body it wrote and runs only the fits whose
  targets that body holds (`applyStylesIn`): the chart's two (`.chart`), the scroll hints (`.scroll`), the heat map's
  pin (`.heat`), the agent rows' three (`.ag-fig`, `.ag-model`). Each fit's targets live in one section, and the
  others' widths move only with the page's: when the rewrite brought a vertical scroll bar or took one away, every
  fit runs. A whole render, a section put back by the provider switch, a resize and a section opened keep the
  whole-page path. A fragment notes only its own section's state as fitted (`noteFittedOpen(body)`): a reader's toggle
  of another section still queued when the fragment arrives runs every fit. Measured in headless Chrome at 300 px on a synthetic world (400 days, 100 projects), the ten
  fragments of one reply, median of seven: the default sections 103 → 64 ms, all eighteen 140 → 68 ms, the default
  sections with a 1,698-row agent tree 486 → 56 ms; the page after a whole push and the fragments of 5 and 60 seconds
  later is pixel for pixel the same at 300 and 600 px, both themes.
* **A large agent tree waits longer (2.1.3).** Every push of the Agents section rewrites and lays out the whole tree,
  linear in its rows, and an opened tree was pushed every two seconds whatever its size. `sectionIntervalOf` keeps
  two seconds up to a 400 KB fragment and a millisecond per 200 characters beyond it; a reader's own click still
  goes at once. Measured in headless Chrome at 300 px on a synthetic tree of 1,698 opened rows: the fragment is
  1.03 MB and its push costs the page 334 ms (build 16, `innerHTML` 76, glue 29, layout 214) — every 2 s 17 % of a
  core, every 5.2 s now 6.5 %; the default page's tree (44 KB) still goes every two seconds.
* **The page's script without its comments (2.1.3).** The page's script is inlined into every dashboard document
  (`buildWebviewText` in `build.mjs`), and it went with its comments and indentation. It is now built with esbuild's
  `minifyWhitespace` — whitespace and comments only, every name as written; the section-fields guard
  (`test/sectionFields.test.ts`) scans the source, never this text. 168,361 → 138,784 bytes, 29.6 KB less in every
  document and in `dist/extension.js` (1,478,960 → 1,450,058 bytes). Eight pictures of synthetic pages in headless
  Chrome (English in both themes and with every section, Arabic; 300 and 600 px) after a whole push and the fragments
  of 5 and 60 seconds later are pixel for pixel the same. Minifying the host bundle as well (−540 KB in the `.vsix`, about 8 ms of
  activation) would leave its stack traces unreadable without a source map the package does not ship — not done.
* **A quota file's write is the tick's frame (2.1.3).** A change of the status-line mirror, of `~/.claude.json` or of a
  configured quota cache file draws the status bar with the new reading at once and leaves the view model to the
  one-second tick, which builds it at most every five seconds (`VM_MIN_INTERVAL_MS`); it built the whole model at once
  for every write. The bridge writes the mirror at every status-line run — about every 300 ms while a session streams —,
  so every window built the model two or three times a second. Measured in the fake host on a synthetic store of 3,240
  buckets, a write every 300 ms for 20 s: 44 view-model builds and 2.4–2.8 s of CPU before, 4 builds and 1.0 s after. The
  dashboard's context, prompt-cache and quota cards follow such a write up to five seconds later; a finished fetch, a
  message of the page and a setting still rebuild the model at once.
* **The status bar hands over what moved (2.1.3).** The bar is drawn every second, and VS Code sends an item's whole
  entry — text, tooltip markdown, command, colours — to the window at every assignment of one of its properties, equal
  or not. `StatusBar.render` (`src/statusbar.ts`) keeps the model each item last drew and assigns a property only when
  it differs, and shows an item once, when it is made; and one frame builds each provider's usage table and the price
  line once (`RenderContext.memo` in `src/statusText.ts`), where every window item, the tokens and the cost item built
  them again. In the fake host, a leading window idle for a minute: 720 property assignments and 256 KB of tooltip
  markdown before, none after. One frame with full tooltips and nine entries on 2,326 buckets: 55 sums over the
  buckets and a median 10 ms before, 15 and 3.2 ms after.
* **A following window reads its files once at its start (2.1.3).** A window that finds another window's live lease
  when it starts (`Lease.heldByAnother` in `src/lease.ts`, which writes nothing) restores the token snapshot it just
  read under the follower's rule, and its first reload keeps that restore while `state.json` is the file it read; the
  reset history is read again only when `quotaHistory.json` changed since the last read; and the window's first frame
  is the one view-model build of its start. It read `state.json` and `quotaHistory.json` twice and built the model
  three times. A window that gets the lease after all restores the snapshot again under the leader's rule. In the fake
  host on a 5.4 MB synthetic snapshot and a 640 KB reset history: 10.9 MB and 1.3 MB read and 645–685 ms to
  `activate()` before, 5.4 MB and 0.6 MB and 298–319 ms after.
* **A reading costs the history its own stream (2.1.3).** The leader saves the quota history at every kept reading — at
  every percent step of the status-line mirror. `QuotaHistory.add` (`src/quotaHistory.ts`) finds the stream's previous
  sample in a map of each stream's newest (a scan only for a reading older than that), inserts the sample in place and
  thins only the streams it touched; it thinned and sorted the whole store and rebuilt its key set. `save()` re-reads
  and merges the file only when its stamp (inode, size, modification time) differs from the one this instance last
  read or wrote, and builds the file's text once, for the A6-6 compare and the write. The merge of the window's own
  file brought back only what its own thinning had dropped; on 60 seeded replays of 400 readings, old and new code
  side by side, the reset history's cycles are the same at every step after the first prune and before it differ only
  in a cycle's reset time, within the reset time's jitter (≤ 0.15 s). On a 90-day store of 13,325 samples (1.4 MB): a
  median 10–14 ms to add and 65–75 ms to save before, 2.2–3.2 ms and 9–26 ms after.
* **The bridge's state from stamps (2.1.3).** Every view-model build asks `state` (`src/bridge.ts`) whether the
  status-line bridge is installed and shadowed, and it read and parsed `settings.json`, `settings.local.json` and the
  managed settings each time. It now keeps its answer with the stamp (inode, size, modification time) of every file it
  rests on — the three settings files, the script and the node the command names — and with the record and the paths
  it was asked with, and reads again when one of them moved; the bridge's own connect and disconnect forget it
  (`forgetState`). The mirror's age is still the clock's. In the fake host while a session writes, a minute: 36 reads
  of the settings files before, none after (36 stats).
* **The heatmap once a minute (2.1.3).** While a session writes, every build moved today's heatmap cell, and the
  whole fragment — 53 weeks of cells, 28 KB — went every five seconds, 40 % of what the page was sent. The section
  now waits a minute between pushes (`SECTION_MIN_INTERVAL_MS`), and lists the reader's switches that redraw it —
  `ui.heatmapMetric`, `provider`, `ui.models`, `ui.projects` — so `holdFor` answers those at once. In the fake host, a
  minute of a session writing a line every two seconds: 12 heatmap pushes of 335 KB and 845 KB to the page in all
  before, one of 28 KB and 538 KB after.
* **The timed save rides the tick (2.1.3).** The timed save had a five-second timer of its own (`SAVE_MS`) that woke
  every window twelve times a minute to find, nearly always, nothing to save; the one-second tick (`TICK_MS`) looks
  instead, with `timedSaveDue`'s slack half of the tick. The cadence is as before — at most every 30 seconds while a
  session writes —, and a first change after a quiet spell is saved within a second instead of five. In the fake host,
  a leading window for a minute with an agent running: 90 timer wakeups before (60 of the tick, 24 of five-second
  timers), 78 after (12 of the agent poll).

Building the view model — at most every five seconds (`VM_MIN_INTERVAL_MS`), from every bucket the
store holds, table after table — asks the same few questions thousands of times: the local day and
hour of an hour bucket, a model's name without its date and context suffix, a model's price on a day.
Since 1.8 each answer is looked up once and kept:

* **The calendar parts of an instant** per time zone and minute (`partsOf` in `src/time.ts`), at most
  20 000 (`PARTS_MEMO_MAX`). An answer carries nothing below the minute, and from 1973 on every zone's
  offset is a whole number of minutes; before that (`PARTS_MEMO_FROM_MS` — Liberia's −0:44:30 lasted
  until 1972) two instants of one minute could fall on two days, so those are worked out every time.
* **A model's normal name** (`normalizeModel` in `src/prices.ts`), at most 1024 names
  (`MODEL_MEMO_MAX`), and **its price on a day** per pricing-options object (`priceOf`), at most
  20 000 per object (`PRICE_MEMO_MAX`). A build makes one options object and hands it to every table,
  the cards and the Agents tree, so each model is priced once per day of its usage; a kept price is
  frozen, and no caller writes into one.

A full memo is emptied whole — there is no bookkeeping in the hot path. The figures are the same:
the tests hold every answer, and five whole view models, against the path without the memos
(`resetTimeMemos(false)`, `resetPriceMemos(false)`). On a synthetic store of 8 700 hour buckets a
build took a median 36 ms instead of 53 in UTC (55 instead of 73 in Europe/Berlin), on the harness's
large agent run 15 ms instead of 17 — measured on the developer's machine, not a promise.

* **The day an hour bucket falls on** per time zone and day boundary (`dayOfHourMemo` in `src/agg.ts`,
  `dayOfBucket` in `src/stats.ts`). Since 1.9 each memo keeps the zone and the boundary hour as two
  fields and compares them, where it built a key string of both for every bucket it was asked about —
  44 % of a build's CPU time in Europe/Berlin, 8 % in UTC; now 6 % in either. The tests hold both
  against `dayOfHour` without a memo, over 5000 hours in ten zones at the boundary hours 0, 4 and 23.
  On the same store a build now takes a median 26 ms instead of 49 in Europe/Berlin and 26 instead of
  31 in UTC, before and after measured on one day (the machine's figures move from day to day). And a
  cost series asked for without pricing options is priced through one frozen empty options object
  (`NO_PRICING`), not a new one per bucket, so `priceOf` keeps one memo for it.
* **2.1.1: a transcript's placement, `~/.claude.json`, the history file.** `claudePlacement` (`src/agg.ts`) keeps its
  last answer — a transcript's session, run and project segment are the same for every line of it — for the roots it
  was found under: a cold scan of 200 synthetic transcripts with attribution on took a median 3.6–3.8 s instead of
  5.1–5.3 s. `readClaudeJsonUtilization` (`src/quota.ts`) parses `~/.claude.json` again only when its inode, size or
  modification time moved, and decides the 24 h staleness on every call: on a synthetic 20 MB file a read every five
  seconds took a median 79 ms, now under 0.1 ms. And `QuotaHistory.save()` leaves a file alone that already holds what
  it would write, so the five-minute save of a quiet machine no longer gives `quotaHistory.json` a new inode that
  every other window answered with a reload. The leader's timed save of the token snapshot runs at most every 30
  seconds while a session writes (`AGENT_SAVE_MS`; 2 writes a minute where there were 12, 14 MB a minute instead of
  86 MB on a 7.2 MB snapshot), and a following window reads the snapshot again only when `state.json` changed —
  not for a write of the quota files.
