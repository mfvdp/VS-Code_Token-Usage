<!--
SPDX-FileCopyrightText: 2026 Frederik Marx
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# Status bar

Part of the [Token Pace documentation](../README.md#documentation).

## What an entry is made of

```
[state glyph] LABEL WINDOW [bar] VALUE [indicator] [· resets …] [$(history) age]
   $(warning)   CC    5h   ██┃▁▁▁▁▁  25%     ▲      · resets 2h14m   $(history) 12m
```

* **Entries.** `tokenPace.statusBar.show` is an ordered array of `claudeQuota`, `codexQuota`,
  `extra`, `context`, `tokens`, `cost`, `forecast`, `budget`, `agents`, `cache`. The array order is the display
  order (drag the rows in the settings UI); the order *inside* one entry is fixed. An empty
  list hides the status bar entirely. `context` is off by default and appears only while the
  Claude Code status line is connected — it is one session's context window, never an account
  figure. `budget` is off by default too and shows the configured budget closest to its own
  limit (`budget 63%`, `budget ~63%` for a money budget, `budget 118% over` — the bar's notation, as in the
  quota entries); the tooltip lists all of them, each share written as a sentence writes it
  (`63 %`). `agents` is off by default as well and counts the Claude Code agents running
  right now — `~3 running`, `~1 running` — the same count as the heading of the
  [running list](agents.md#running-now), so inferred and marked `~`; it is hidden while none runs.
  It has no colour, no alarm and no word for a finished agent. Its tooltip says what running
  means, names the first five entries of the running list — the agent's name with the model's
  whole id, and where it sits — and counts the rest (`and 2 more`). `cache` is off by default as
  well and appears only in the last five minutes of a Claude Code session's one-hour
  [prompt cache](prompt-cache.md): `$(watch) cache 4m`, under a minute `$(watch) cache 45s`, with
  `~` when the expiry is estimated from the session's transcript rather than reported by the status
  line (`$(watch) cache ~4m`), and `+1` for every further session whose cache cools at the same time
  (`$(watch) cache 4m +1`). The countdown is the session's whose cache expires first, in whole
  minutes left. It is hidden while no watched cache is cooling: a warm cache is not news, and a
  cold one is the dashboard's Claude card's to say. No colour, no alarm; a screen reader hears it in words
  (`Prompt cache of Session Tue 14:20 · 9d0eb37a cools in 4 m 10 s`, `… cools in about 4 m 10 s
  (estimated)`). Its tooltip names each cooling session — at most three, then `and 1 more` —, what
  a cold start would cost (the compact tooltip leaves the cost lines out), and the action row.
* **The keep-warm countdown** (1.8, opt-in) is not an entry of `statusBar.show`: while the opt-in
  [keep-warm line](prompt-cache.md#keep-warm-in-a-terminal-opt-in) is switched on and allowed and a
  countdown runs, its own item `tokenPace.keepWarm` stands before every other Token Pace item
  (priority 1001), on the side `alignment` names, whatever `statusBar.show` lists — a line is never
  typed without it on screen: `$(watch) keep warm in 42 s · cancel`, counting down each second from
  60, with no colour and no alarm. A click cancels the line, and keep-warm for the rest of that
  session's idle phase; after the line went it reads `$(watch) keep-warm line sent` for 10 seconds.
  Every text it shows is in [the states table](status-bar-states.md).
* **The dashboard's provider switch does not reach the bar.** Whatever the switch at the top of the
  dashboard shows — `Claude Code`, `Codex` or `All` —, the entries, their tooltips, the `budget`
  entry (every budget), the `agents` entry, the `cache` entry and the alerts stay as the settings above make them: the
  switch is a view of the dashboard, the markdown view, the Quick Pick and *Copy Usage Summary*, and
  a view of the panel does not hide a quota window from the bar ([Dashboard](dashboard.md)).
* **Density.** `full` (default) gives every window its own entry (`CC 5h ██▁▁▁▁▁▁ 25% · resets 2h14m`,
  the time marker off), `compact` folds a provider's windows into one item (`CC 25%·2h14m | 69%·6d`), `minimal` folds every
  provider into a single `TP 69% ▲`. Problem states are never folded — a named cause is the point.
* **Window selection.** `tokenPace.windowSelect`: `worstPace` (the worst pace verdict, and within
  one verdict the most-utilised of those windows — the default, so each tool contributes exactly
  one entry), `all` (every window, up to nine entries), `leading` (the most-utilised window per
  tool), `session`, `weekly`, or `auto`. **The `auto` rule:** session windows only, unless *every*
  session window is below **30 %**, in which case every window is shown. The tooltip states
  what `auto` decided and why. A filter that would match nothing falls back to the full list.
  *Token Pace: Cycle Status Bar Windows* steps through the values without opening settings.
* **Bar.** `barWidth` (0–20, default 8; `0` leaves the percentage), `barStyle` (`line` /
  `shade` / `none` — how the *empty* part is drawn), `barGlyphs` (`blocks`, `shapes`, `dots`,
  `pie`). All four glyph sets exist because block elements are not shipped in every status bar
  font; each set stays inside one Unicode block so the bar cannot jitter between fallbacks —
  which is also why `line` and `shade` differ only for `blocks`: `shapes` and `dots` draw their
  own empty glyph (`□`, `○`), `pie` has no empty part, so there only `none` changes anything.
* **Time marker.** `timeProgressStyle`: `marker` (the `┃` sits where the window's own clock
  stands — needs a width of at least 6), `bar` (a second track underneath), `none`. This is
  what makes pace readable **without colour**: fill that has not reached the marker is reserve,
  fill beyond it is ahead of pace — left of the marker and right of it, since the bar fills from
  the left. In Arabic, Hebrew and Persian the bar draws from the right, fill first, beside the
  entry's label, and the marker is placed from the right too: fill before it is reserve, fill
  beyond it — to its left — is ahead of pace. The settings say it by the marker too, so their
  words hold for a bar drawn either way.
* **Indicator.** `tokenPace.indicator` decides whether the verdict is signalled by `color`,
  `glyph` (`▲` / `▲▲`), `both` (default) or `none`. Colour alone is invisible to red-green
  colour blind readers and disappears in themes that tint the whole status bar.
* **Remaining mode.** `percentMode: remaining` turns the number into what is left and mirrors
  the bar; the choice is carried through item, bar direction, tooltip header and legend.
  `used` is rounded, `remaining` is floored, so neither mode ever claims headroom that is not
  there. The dashboard's quota bar tells a screen reader the used share in either mode (`7 d: 62% used`), as its
  value does (2.1.3).
* **Countdown.** `resetFormat`: `none`, `relative` (`45m`, `2h14m`, `3d 5h` —
  `CC 5h 25% · resets 2h14m`), `absolute` (`06:00`, with a weekday prefix beyond a day —
  `CC 5h 25% · resets at 06:00`, `· resets at Mo 06:00`), `both`
  (`CC 5h 25% · resets at 06:00 (in 2h14m)`). `resetHourCycle` picks 12- or 24-hour (`06:00 AM`,
  `06:00`); `auto` takes the hour cycle of the locale the extension host runs under — what `Intl`
  resolves without a locale tag, normally the operating system's —, not the language of Token Pace's
  texts, which decides the rest of the clock time's form. The countdown is always introduced by the word
  `resets` (`resets at` before a clock time) — a bare `· 2h14m` would read like the age suffix,
  and the two move in opposite directions. A window whose provider states no reset time gets
  **no** countdown, ever. The settings quote these examples as the bar prints them, in each
  language's own words (a German bar says `· Reset in 2h14m`, `· Reset: 06:00`, and
  `· Reset: Mo 06:00` a day or more ahead).
* **Age.** `showAgeInItem`: `never`, `whenStale` (default), `always`. The age is recomputed at
  every redraw, so it never freezes at the value it had when it was fetched. A reading older
  than `staleAfterMinutes` (default 20) is greyed with `tokenPace.stale`, marked in the
  tooltip, loses its alarm background, and may not raise an alert. Under `quotaSource` `auto` or
  `cache`, which make no fetch of their own, the tooltip says so beside such a reading, in a
  paragraph after the freshness line (1.15): `$(info) Token Pace makes no fetch of its own while
  tokenPace.quotaSource is “auto”. Source of this figure: claude.json.`
* **A push from Codex.** With the standing app-server connection (the default,
  [The Codex app-server](quota-sources.md#the-codex-app-server)) the Codex entry's figure may change
  between two fetches, when Codex pushes an update — nothing else of the entry changes.
* **A failed fetch of our own.** When a reading is stale because of a transient failure of Token
  Pace's own fetch after it was taken (a `429` and its backoff, a server or network error), the item
  says so after the age:
  `$(history) 2h · $(clock) retry 1h12m` — the countdown is the next attempt. Once that time has
  passed it reads `retry due`, and `retry waiting for focus` while this window has been in the
  background for more than ten minutes (`tokenPace.pollOnlyWhenFocused`); with no known time it is
  plain `retry`. The suffix appears only while the reading is stale — a fresh reading beside a failed
  fetch keeps its text — and it is words and a codicon only: the item keeps the grey
  `tokenPace.stale` gives it, with no alarm. The tooltip names the failure whenever the last attempt
  failed, stale or not, in a line after the freshness line: `$(clock) Last attempt at 14:20 failed:
  HTTP 429 — backing off before the next attempt · next attempt in 1h12m`. The same sentence stands
  under the header of the dashboard's quota card, in the markdown view, in the Quick Pick and in
  *Copy Usage Summary*. A permanent cause — no or rejected credentials, a `403`, no `codex`
  executable — adds nothing beside a reading: the item and its tooltip read as without it, and the
  cause is the item's own state once no reading is left ([status-bar-states.md](status-bar-states.md)).
  `retry due` and `retry waiting for focus` are said only of an attempt that would be made; while a
  fresh reading from the status line or a cache file answers the fetch, neither is.
* **Labels.** `tokenPace.labels` overrides the provider prefix (`claude`, `codex`, and
  `summary` for the collective item) or a single window by its id — `session:300`,
  `weekly_all:10080`, `weekly_scoped:10080:fable`, `codex:300`, `codex:10080`. Values are cut
  at 40 characters. Labels *we* derive are shortened to `labelMaxChars`; a label you set
  yourself is never shortened.

## Special states

| Text | Meaning |
|---|---|
| `$(warning) CC 5h ██████┃█ 100% exhausted · resets 47m` | exhausted (≥ 99.5 %) — alarm background; the state is also said in words, because the icon and the background can both be switched off, and every countdown is named `resets`, so it can be read neither as a percentage nor as the reading age |
| `⛔ CC 5h ████████ 100% limit reached` | the provider itself reports the limit as reached — a flag, not a derivation |
| `CC 5h ████████ 111%` | above 100.5 %: usage billed beyond the plan. `overflowDisplay: clamp` shows `100%` instead — the figure is real, not a rounding error |
| `CC 7d ∞ · resets 3d 5h` | a window or credit pot without a limit: no bar and no pace, because there is no denominator |
| `CC 5h ▁▁▁▁▁▁▁▁ reset due` | the reset has passed and no reading newer than it has arrived. The gauge is never set to 0 by us; a re-poll is scheduled instead |
| `CC 5h ██┃▁▁▁▁▁ 25% · resets 2h14m $(history) 2h · $(clock) retry 1h12m` | the reading is stale because of a transient failure of our own fetch (a `429`, a server or network error); the countdown is the next attempt (`retry due` once it has passed, `retry waiting for focus` while a background window holds it back). Grey, never an alarm |
| `CC extra $12.00 of $50.00 · 24 %` | extra usage, in its own blue |
| `CC $(graph) 5h ~empty in 40m` | the forecast entry — an estimate, and it carries `~` |
| `Σ 3.1M · today` / `Σ 12.3M · 7d` | tokens for `summary.period` and `summary.scope` (`both` — every provider, Gemini CLI included —, `claude`, `codex` or `gemini`); the period is always named |
| `~$1.23 · today ⚠` | hypothetical API cost; `⚠` means some tokens have no price and are missing from the sum |
| `~3 running` / `~1 running` | the `agents` entry: Claude Code agents running right now, inferred from their transcripts (changed within the last 10 minutes, no result recorded) — hidden while none runs |
| `$(watch) cache 4m` / `$(watch) cache ~4m` | the `cache` entry: a Claude Code session's one-hour prompt cache expires in four minutes — `~` when the expiry is estimated from the transcript; `45s` under a minute, `+1` for each further session cooling. Hidden while none cools |
| `$(watch) keep warm in 42 s · cancel` | the opt-in keep-warm countdown: in 42 seconds Token Pace types its one line into the Claude terminal if every check still holds then; a click cancels it, and keep-warm for the rest of the session's idle phase. Shown whatever `statusBar.show` lists, never in colour |
| `$(shield) CC consent`, `$(key) CC no token`, `$(cloud-offline) CC offline`, … | a named cause replaces the figure, and the click performs the repair for *that* cause |

Gemini CLI has no entry of its own: it keeps no quota on the machine ([Quota sources](quota-sources.md)), so
there is nothing a quota entry could show; its tokens and API cost are in the `tokens` and `cost` entries
while `summary.scope` is `both` or `gemini`.

The full matrix — every text, which state wins, which colour, and the one thing to check —
is [status-bar-states.md](status-bar-states.md).

## Clicking

`tokenPace.clickAction` is `dashboard` (default), `menu`, `refresh` or `openWebsite`. In a
problem state the click always performs the repair step for that cause instead — the table in
[If the bar says …](troubleshooting.md) lists which. *Token Pace: Show Actions Menu* is a
QuickPick with every action, including *Show usage as text (Markdown)*; an action the current
state cannot perform stays in the list and says why
(`disabled: another VS Code window holds the lease and polls`) rather than disappearing.

## Tooltip

`tokenPace.tooltip`: `full`, `compact` (title, window table, freshness, footer — at most
twelve lines) or `off`. The full tooltip carries the window table
`Window | Used | Elapsed | Pace | Resets`, a forecast line per window that has one, the `auto`
explanation, extra usage, the freshness line (`Updated 3 min ago · cache file`), token tables
for today / 7 days / 30 days, the composition and cache-hit line, a provenance line
(`measured: quota, tokens · estimated: ~API cost`), the explanatory paragraphs, and the action
footer. `tooltipExplanations` is **off** by default — the paragraphs are worth reading once,
not on every hover; `true` brings them back. The uncertainty markers (`~`, `⚠`) and the
provenance line are never hidden by it. Neither is the price line (1.11): under every token table with
an *API cost* column — the quota entries', the tokens and cost entries', the budget entry's — one italic
line names the day the price table was checked, the rows checked later, *your configured rates* while a
multiplier or custom prices apply, and the pages the tooltip's own providers' prices were read from, by
host name (*Prices as of …; checked later: … Price sources: docs.claude.com, platform.claude.com.*;
a Codex tooltip names no Claude row) — see [The “API cost” column](cost.md).

The Claude tooltip also lists the Claude Code sessions whose one-hour prompt cache is cooling or
has gone cold within the hour — at most three, the most urgent first, then how many more — each as
the dashboard's Claude card says it: its state (`$(database) Session Tue 14:20 · 9d0eb37a · prompt
cache cools in 4 m 10 s (1 h TTL)`) and, under it, what a cold start would cost. Where the status-line
bridge describes the session the figures are the ones Claude Code reports; where it does not, they are
estimated from the session's transcript, carry `~` and say *estimated from the transcript*
([Prompt cache](prompt-cache.md)). When the Claude status-line bridge is connected, one further row states the prompt
cache that status line last reported — warm or cold, its TTL, the countdown to its expiry and the hit
ratio, each part a `–` where the reading did not carry it —, unless its session is one of the rows
above: one row per session. The compact tooltip leaves all of them out.

In Arabic, Hebrew and Persian every entry's text, name and tooltip carry invisible direction marks, so that its words
read from the right while its figures and names stay left to right, and its icon stays at the entry's left edge
([Languages](languages.md#right-to-left)); the words a screen reader says carry none. The bar's glyphs, which are
neither letters nor figures, take the entry's direction: they draw from the right, fill first, as the dashboard's
quota bars fill from the right. In the settings page a lone bar example between right-to-left words — “██▁┃▁▁▁▁” —
draws from the right as well, while an example that begins with a Latin label, “CC 5h ██▁▁▁▁▁▁ 25% · …”, stays
left to right: a description can carry no direction mark to make the two agree.

Only this extension's own argument-less commands are ever linked from the tooltip, and a link
that would do nothing in the current state — *Fetch now* while consent is denied, in
`quotaSource: cache`, or while another window polls — is rendered as plain text instead of
pretending.

## Colours

Four contributed theme colours, overridable in `workbench.colorCustomizations`:

```jsonc
"workbench.colorCustomizations": {
  "tokenPace.paceOk":    "#89D185",  // on pace, or spare left over       (dark default)
  "tokenPace.paceWarn":  "#CCA700",  // ahead of pace (beyond the band, if one is set)
  "tokenPace.paceAhead": "#D18616",  // second level, only with pace.levels: graded
  "tokenPace.stale":     "#8B8B8B"   // reading older than staleAfterMinutes
}                                    // stale defaults to descriptionForeground
```

Each colour ships a default for all four theme variants; the values above are the dark ones,
except `tokenPace.stale`, which follows the theme's `descriptionForeground` unless you set it.

`colorMode: monochrome` drops the colours entirely and leaves the signal to the glyphs. The
alarm background of an exhausted window is not a colour setting and stays either way.

## Previewing

**Token Pace: Preview Status Bar States** renders synthetic versions of every state into their
own `tokenPace.preview.*` items, each marked `[preview]`, using your current format settings —
so a glyph set or a bar width can be judged without waiting for the state to happen for real.
It ends after 60 seconds, on a click, or when the command is run again. It reads no file,
writes no file, and never mixes with the live items.
