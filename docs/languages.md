<!--
SPDX-FileCopyrightText: 2026 Frederik Marx
SPDX-License-Identifier: AGPL-3.0-or-later
-->

# Languages

Part of the [Token Pace documentation](../README.md#documentation).

Token Pace's own texts — the status bar and its tooltips, the dashboard, the Quick Pick, the
markdown document, alerts, notifications and dialogs — come in twenty-nine languages: English and
German, and since 1.9.0 twelve more — Français, Español, Português (Brasil), Italiano, 日本語, 한국어,
简体中文, 繁體中文, Русский, Türkçe, Polski and Čeština —, since 1.11.0 twelve more again — Nederlands,
Українська, Svenska, Norsk, Dansk, Suomi, हिन्दी, Bahasa Indonesia, Tiếng Việt, Ελληνικά, Magyar and
Română —, and since 1.13.0 three written from right to left — Arabic (العربية), Hebrew (עברית) and
Persian (فارسی), for which the dashboard is mirrored ([Right to left](#right-to-left)). You choose one
with the flag at the top of the dashboard or with the setting `tokenPace.language`; `auto`, the
default, follows VS Code's display language.

## The picker and the setting

**The flag.** The dashboard's top row holds the provider switch — *Claude Code · Codex · Gemini CLI · All* — and,
at its end, a button with the flag of the language the texts are in now: the US flag for English.
Its tooltip says what the picker can switch and what it cannot (below). Where the row is too narrow
for both, the flag moves onto a line of its own under the switch, at its end (the right end left to
right, the left end in Arabic, Hebrew and Persian); the switch's buttons stay on one line.

**The list.** A click on the flag — or Enter, Space, ↓ or ↑ on it — opens the list: *Automatic*
first, then every language this build ships a translation for, in the order of the table below —
thirty lines. Each line shows the language's flag, its own name, and — where the two differ —
its name in the language you read now (*Deutsch* · German). *Automatic* says what it would show:
*Automatic — as VS Code (English)*, or, when Token Pace has no translation for VS Code's language,
*Automatic — VS Code's language (bg) has no translation here, so English*. The chosen line carries
a ✓. A list taller than the window scrolls inside its box, the two lines under it staying in view:
what switches at once and what follows VS Code — *Token Pace's own texts switch at once. The
settings, the command titles and the walkthrough follow VS Code's display language (Configure Display
Language).* —, and who translated the languages — *The languages beyond English and German were
translated by AI agents and checked by tests, not by native speakers.*

**The keyboard.** In the list ↓ and ↑ move (from the last line to the first and back), Home and End
go to the first and the last, Enter or Space chooses, Escape closes it and puts the focus back on the
flag, Tab closes it without a choice. Nothing is chosen by moving. Typing a letter — without Ctrl, Alt
or ⌘ — moves the focus to the next line after the focused one whose own name or name in your language
begins with it, round the list: on an English page `h` reaches *हिन्दी* (Hindi), then *Magyar*
(Hungarian), then *עברית* (Hebrew); a letter no name begins with moves nothing, and typing chooses nothing either — Enter or
Space does. A screen reader hears the button as a menu button named "Language: English (automatic)" —
"Language: English" once you chose English —; the flag itself is decoration and is not announced.
Each line is heard by its name, the language's own name in its own voice where the screen reader has
one. In a German window the button is named „Sprache: Deutsch (automatisch)" and the first line reads
*Automatisch — wie VS Code (Deutsch)*. After a choice the focus is back on the flag, which is then named
in the new language; a switch made elsewhere — in the settings UI, or in another window — puts the
focus back where it was on the page.

**The setting.** A choice writes `tokenPace.language` into your user settings, the way *Cycle Status
Bar Windows* writes `tokenPace.windowSelect` — only on that click, only that key, and never into a
workspace's settings: the setting has application scope, so a cloned repository's
`.vscode/settings.json` cannot switch your language. *Automatic* removes the key again; the line that
is already chosen writes nothing. If VS Code cannot write your `settings.json`, a warning says so and
nothing changes. The setting can be set in the settings UI as well — `auto` or one of the ids of the
table, each offered with its own name; any other value (another case, a path) counts as `auto`, and
the log says so. A setting that names a language the installed build carries no translation file for
shows English, and the list then checks no line. See [Settings](settings.md).

## `auto`

`auto` takes the display language VS Code reports (*Configure Display Language*), in lower case.
**VS Code reports a display language only while its language pack is installed**: without the pack
it reports English — a window started with `--locale=pt-br` and no Portuguese language pack reports
`en` —, so `auto` shows English there, and the list's first line says *Automatic — as VS Code
(English)*. Choosing *Português (Brasil)* in the list shows Portuguese all the same: the picker needs
no language pack. Where Token Pace has the language VS Code reports, it is shown; otherwise the tag
loses its last part, again and again — `de-ch` becomes `de` — which is the rule VS Code itself applies
to the settings' own texts, so the texts and the settings UI agree; and where nothing is left, the
texts are English. `pt-pt` therefore gets English: Token Pace has Brazilian Portuguese, `pt-br`, but
no `pt`. VS Code 1.138 hands a regional display language over as the language of its pack — a window
started with `--locale=de-ch` and the German pack reports `de` —, so a Swiss German window shows
German.

**Which languages VS Code can report.** Microsoft ships a language pack for each display language VS
Code itself comes in. Of Token Pace's twenty-nine that is German, French, Spanish, Brazilian
Portuguese, Italian, Japanese, Korean, Simplified and Traditional Chinese, Russian, Turkish, Polish,
Czech and — of the twelve of 1.11.0 — Hungarian alone. VS Code has a language pack for Hungarian; for
the other eleven — Dutch, Ukrainian, Swedish, Norwegian, Danish, Finnish, Hindi, Indonesian,
Vietnamese, Greek and Romanian — it has none, so `auto` shows English there and the settings stay in
VS Code's language: choose the language with the flag, or set `tokenPace.language`. VS Code's
Hungarian language pack was last updated for VS Code 1.48 (2020); where it sets VS Code's display
language, `auto` shows Hungarian and Token Pace's settings and command titles follow, because VS Code
then reads Token Pace's own `package.nls.hu.json` — what of VS Code's own words that pack still covers
is VS Code's matter. Norwegian is Bokmål — the id is `nb`, the list says *Norsk* —; VS Code has no
Norwegian pack to report `nb`, `no` or `nn`, and Token Pace maps neither `no` nor `nn` onto it: choose
it with the flag or `tokenPace.language: nb` (a display language `nb-no` would reach it by the rule
above). For the three of 1.13.0 Microsoft has no pack at all. For Arabic a community pack exists on
the Marketplace, `Arabic-language.vscode-ar` — not Microsoft's, and not tried with Token Pace by the
author —: where it sets VS Code's display language to `ar`, `auto` shows Arabic and VS Code reads Token
Pace's settings and command titles from its `package.nls.ar.json`, as it does for Hungarian. For Hebrew
and Persian no pack exists, so `auto` shows English there and the settings stay in VS Code's language:
choose the language with the flag, or set `tokenPace.language` to `he` or `fa`.

Under `auto` the numbers and dates follow the tag VS Code reports, as they did before 1.9: a display
language Token Pace has no translation for keeps its own number and date formats, with English words.
A language you choose formats as that language does — Arabic, Hebrew and Persian with the digits 0–9 and
the Gregorian calendar, chosen or under `auto` ([Right to left](#right-to-left)).

## What switches at once, and what cannot

**At once, without a reload**: the dashboard — every section, the provider switch, the picker, the
page's own words, its numbers and dates — keeping its scroll position and the keyboard focus, and
mirrored when the new language is written from right to left, or turned back when it is not; the
status bar's texts, tooltips and accessible names, the keep-warm countdown among them; the markdown
document and the agent hook's setup document while they are open; and from then on every Quick Pick,
alert, message, dialog and consent text, and every notification Token Pace sends to a channel (1.12).

**Not with the picker:**

* **The manifest.** The settings UI, the command titles in the Command Palette, the view's and its
  container's names, the walkthrough's titles and the Extensions view's name and description follow
  VS Code's display language: VS Code reads them from `package.nls.<language>.json` when it starts and
  offers an extension no way to have them read again. So with VS Code in German and the picker on
  Français, the settings are German and everything Token Pace draws is French. *Configure Display
  Language* — which restarts VS Code — changes them. The walkthrough's three step pages are English in
  every language.
* **What is open at that moment.** A Quick Pick, a modal dialog, an alert or another message keeps the
  language it was opened in until it closes; VS Code gives no way to rewrite one.
* **The words of the last failed attempt.** When Token Pace's own quota fetch fails, the reason is
  written down in the language of that moment and kept; it stays in that language until the next
  attempt. Every reading that can be made again is made again at the switch.
* **What stays English on purpose**: the debug log, the diagnostics report and the CSV and JSON
  exports — they are pasted into issues and have to be readable by a maintainer —, the keep-warm line
  and the terms passage the keep-warm consent quotes, command and setting ids, codicon names and
  product names.

## The twenty-nine languages

| Id | Language | In English | Flag | Since |
|---|---|---|---|---|
| `en` | English | English | United States (`us`) | 1.0.0 |
| `de` | Deutsch | German | Germany (`de`) | 1.3.0 |
| `fr` | Français | French | France (`fr`) | 1.9.0 |
| `es` | Español | Spanish | Spain (`es`) | 1.9.0 |
| `pt-br` | Português (Brasil) | Portuguese (Brazil) | Brazil (`br`) | 1.9.0 |
| `it` | Italiano | Italian | Italy (`it`) | 1.9.0 |
| `ja` | 日本語 | Japanese | Japan (`jp`) | 1.9.0 |
| `ko` | 한국어 | Korean | South Korea (`kr`) | 1.9.0 |
| `zh-cn` | 简体中文 | Chinese (Simplified) | China (`cn`) | 1.9.0 |
| `zh-tw` | 繁體中文 | Chinese (Traditional) | Taiwan (`tw`) | 1.9.0 |
| `ru` | Русский | Russian | Russia (`ru`) | 1.9.0 |
| `tr` | Türkçe | Turkish | Türkiye (`tr`) | 1.9.0 |
| `pl` | Polski | Polish | Poland (`pl`) | 1.9.0 |
| `cs` | Čeština | Czech | Czechia (`cz`) | 1.9.0 |
| `nl` | Nederlands | Dutch | Netherlands (`nl`) | **new in 1.11.0** |
| `uk` | Українська | Ukrainian | Ukraine (`ua`) | **new in 1.11.0** |
| `sv` | Svenska | Swedish | Sweden (`se`) | **new in 1.11.0** |
| `nb` | Norsk | Norwegian | Norway (`no`) | **new in 1.11.0** |
| `da` | Dansk | Danish | Denmark (`dk`) | **new in 1.11.0** |
| `fi` | Suomi | Finnish | Finland (`fi`) | **new in 1.11.0** |
| `hi` | हिन्दी | Hindi | India (`in`) | **new in 1.11.0** |
| `id` | Bahasa Indonesia | Indonesian | Indonesia (`id`) | **new in 1.11.0** |
| `vi` | Tiếng Việt | Vietnamese | Vietnam (`vn`) | **new in 1.11.0** |
| `el` | Ελληνικά | Greek | Greece (`gr`) | **new in 1.11.0** |
| `hu` | Magyar | Hungarian | Hungary (`hu`) | **new in 1.11.0** |
| `ro` | Română | Romanian | Romania (`ro`) | **new in 1.11.0** |
| `ar` | العربية | Arabic | Egypt (`eg`) | **new in 1.13.0** |
| `he` | עברית | Hebrew | Israel (`il`) | **new in 1.13.0** |
| `fa` | فارسی | Persian | Iran (`ir`) | **new in 1.13.0** |

The id is the setting's value and VS Code's own name for the display language. The picker offers the
languages whose translation file the installed build carries. English was there from the start and
German since 1.3.0 (the settings since 1.2.0); the other twelve — Français, Español, Português
(Brasil), Italiano, 日本語, 한국어, 简体中文, 繁體中文, Русский, Türkçe, Polski and Čeština — are new in
1.9.0, and the last twelve — Nederlands, Українська, Svenska, Norsk, Dansk, Suomi, हिन्दी, Bahasa
Indonesia, Tiếng Việt, Ελληνικά, Magyar and Română — are new in 1.11.0, and the three written from right to
left — Arabic (العربية), Hebrew (עברית) and Persian (فارسی) — are new in 1.13.0. Norwegian (`nb`) is Bokmål.

**A flag is not a language.** The name always stands beside the flag, and a screen reader does not
announce the flag. English carries the US flag because the author chose it — its words are spelled
the British way (*colour*, *realised*), so the list calls it *English*, not *English (US)* —, Spanish
carries Spain's, Brazilian Portuguese Brazil's, and the two Chinese entries carry China's and
Taiwan's; Hindi carries India's, Greek Greece's, Ukrainian Ukraine's and Norwegian Norway's; Arabic,
a language of many countries, carries Egypt's, Hebrew Israel's and Persian, spoken beyond Iran too, Iran's.
The flags are small drawings shipped inside the extension, so they look the same on every system —
Windows' emoji font draws no flags — with no font and no download; in a High Contrast theme they keep
their colours and get an outline. They are simplified: the eagle on Egypt's flag and the emblem on
Iran's are one silhouette each, and Iran's two bands of script are rows of short strokes. A flag is a
picture of a real thing and is never mirrored, not even on a right-to-left page.

**Fonts.** Token Pace ships no font: the dashboard, the status bar and the dialogs draw हिन्दी and
Ελληνικά — Devanagari and Greek — and Arabic, Hebrew and Persian — the Arabic and the Hebrew script — with
the fonts of your system, as VS Code draws everything. A system
without a font for one of these scripts shows boxes in their place; the words are right, the font is
missing. The flag switches back at once, or set `tokenPace.language` to a language your system has a
font for.

## Numbers, dates and times

Where Token Pace formats a figure, the language decides the digits, the decimal mark and the grouping —
German writes `2,8M` and `1.234.567`, French groups thousands with a narrow space and writes a decimal
comma, Japanese and Chinese write `2.8M` and `1,234,567` as English does, Hindi groups by lakh
(`12,34,567`) and keeps the decimal point —, and the names of weekdays and months. The hour cycle of a
clock time stays what `tokenPace.resetHourCycle` or your system says; the rest of the clock's form is
the language's: Danish, Finnish and Indonesian write `06.00` with a full stop, Hungarian puts the
12-hour mark in front (`de. 06:00`), Arabic and Persian write it after the time in their own script
(Arabic `06:00 ص`, Persian `06:00 ق.ظ.`) and Hebrew the Latin `06:00 AM`. The weekday in front of a clock time is the language's own short
name — `lun.`, `pon.`, `Pzt`, `seg.`, `月`, `周一`, `man.`, `ti`, `Thứ 2` —; English and German keep their
two letters (`Mo 06:00`, `Sa 14:20`), which the settings' own examples quote. The heat map's weekday
words are the translation's own, four characters at most; the weekday in front of a clock time is,
English and German aside, the short form of the language's date format. In Danish, Vietnamese and Polish
the two differ (`ti.` and `tirs.`, `T3` and `Thứ 3`, `Nd` and `niedz.`), because those forms do not fit
the heat map's column — `tirs.` and `Thứ 3` are five characters, `niedz.` six; in the other languages
they differ at most in case or a full stop. In Arabic, Hebrew and Persian the two forms differ in every
weekday, so one window shows both: the heat map and the names of sessions and workflow runs take the
translation's one-letter form (on a Tuesday Arabic `الجلسة ث 14:20`, Hebrew `סשן ג׳ 14:20`, Persian
`جلسهٔ س 14:20`), and a reset clock in front of a time the weekday of the language's date format (on a
Monday Arabic `الاثنين 06:00`, Hebrew `יום ב׳ 06:00`, Persian `دوشنبه 06:00`). Whether the one-letter
forms read well in a name is one of the open questions below. The day of a sparkline's hover label is weekday, day and
month (`Sat 26 Sep`, `sam. 26 sept.`), and where a language writes the month as a number — Japanese,
Chinese, Czech — it is that language's own short date (`9月26日(土)`, `9月26日周六`, `so 26. 9.`). The
calibration's figures take the language's decimal mark (`1,2` in German and French). Since 1.10 so does
every other decimal the dashboard, the tooltips and the text views print — a key figure's change
(`▼ -0,7%`), the plan factor (`×0,4`), a span under ten hours (`2,5 h`); the exports and the diagnostics
report keep the `.`.

**The same in every language** — these are the bar's and the page's own notation, not words: the
countdowns `45m`, `2h14m`, `3d 5h`, `<1m` and `4 m 10 s`; the units inside `2 h 14 min`, `3 d 5 h` and
`12 min` (the words around them are translated: *3 min ago*, *in 2 h 14 min*); the suffixes `K`, `M`
and `G`; the `$` in front of an amount and `<$0.01`; the `%` in the bar; the bar's glyphs (`█┃▁`,
`▲`, `Σ`) and the codicons; the ISO day `2026-09-01`; `1 h TTL`; and the marks `~` (an estimate), `⚠`
and `≈` (a lower bound) and `–` (nothing known).

**The percent follows the number in every language** — `25 %` in a sentence, `25%` in the status bar
—, Turkish included, although Turkish typography and the Turkish number format put the sign first
(`%25`): the Turkish translation keeps the English order in every string, for one style across the
page, the bar and the texts. A known limit, not an oversight. None of the twelve languages of 1.11
puts the sign first, nor do Arabic, Hebrew and Persian, which write `%`, never `٪`, and whose right-to-left lines
show a percentage as one left-to-right unit, `25%`; whether a sentence writes a space before it is the language's
own choice.

**At a narrow width** (1.10) a line never ends between a figure and its unit — `2 min`, `54 %`, `4 m`
stay together in every language —, and since 1.12 a duration's parts stay together too: `~18 h 46 min`,
`3 d 4 h` and `49 min 00 s` are one run each, so each figure of a model's turn line stays whole (`~12 h
05 min`, `P90 ~18 h 46 min` — the line may wrap between the two; since 1.15 `P90` stays with its figure). Since
1.13 so does the prompt cache's countdown: `4 m 10 s` and `1 h 2 m` are one run each. An ISO day never
breaks at its hyphen, and a window's percentage never stands alone on a line: it wraps together with the
verdict beside it. Since 1.14 a label stays with its figure in every language — `Files: 4`, `الملفات: 4`,
`share (83 %)`: the space after a label's colon, and between a word and a bracket that opens on a figure, is a
no-break space, set by the page for every language rather than by each translation. A reading's age (`2 min
ago`, `vor 2 min`) is one run. The chips beside a row's text — the Activity section's usage and cost, the hours'
local and UTC, the cache and chart chips — keep their words whole and stack at the row's end instead of breaking
inside a word. Since 1.15 a figure stays with the word after it as well — `21 days`, `از 21 روز` —: the space
between a figure and the next word is a no-break space in every language, one space only (`3 of 5 requests` keeps
the space between *of* and `5`), and a figure is a run without a letter, so an identifier that ends in a digit — a
session id, a model id, a pseudonym — keeps its space before the next word. A figure after a plain word without a
colon stays with that word only where the word is the figure's name — `CV 0.36` (German `VK 0,36`), `P90` before a
turn time, the Activity line's *streak*, *longest*, *active* and *peak*, the Records' longest streak, the counts the
Data quality lines and the chart's caption name in the languages that put the name first —: a list of the page's
texts, not a rule about every word. A figure after an ordinary word of a sentence (`used 45 %`, `in 3 h`) may still
start the next line, and so may the Records' *Peak day* and its date, which glued together would tear the name
inside its word in a narrow card.

**Lists** (1.14). A list of names — model ids, folder names, sources, roots — is joined by the language's own
list separator, one translated text `{0}, {1}` applied pair by pair: `, ` in English and German and in most
languages, `، ` in Arabic and Persian, `、` without a space in Japanese and in Simplified and Traditional
Chinese — the translating agent's choice there, where `,` would do as well. Nothing more than the separator: no
*and* before the last item and never a direction mark. `Intl.ListFormat` is not used: its lists of units write no
comma in English's narrow form, no separator at all in Chinese, a bare space in Japanese, an *and* before every
item in Arabic and a right-to-left mark in Persian. The diagnostics report, English data pasted into issues, keeps
the English `, `.

**Clock stamps** (1.14). A time that may lie on another day — `14:20` today, `2026-09-26 14:20` otherwise, as
the agent details, the prompt cache's lines and the last failed attempt print it — takes a label or brackets in
every language where the language's preposition takes a clock hour only: German writes „abgelehnt (14:20)", „Der
Agent-Hook meldete (14:20): wartet auf Freigabe.", and the quota explanation's reset of a full window
„erschöpft bis zum Reset (Do 06:00)" — the weekday a day or more ahead. Where a language's word for *at* reads with
a date as well, it stays (Indonesian *pada*, Romanian *la*, Vietnamese *vào* in a sentence, Arabic *في*, Hebrew
*ב-*, Persian *در*, the particles of Japanese, Korean and Chinese) — each of them the translating agent's reading,
a question for a native speaker below. Since 1.15 two more clocks may lie on another day — the prompt cache's
expiry of an earlier day's reading and the local estimate's first counted hour before midnight (German „abgelaufen:
…", „erstmals gezählt: …") —: seventeen languages write a label before them, and Japanese, Korean, Simplified and
Traditional Chinese, Hindi, Indonesian, Romanian, Arabic, Hebrew and Persian keep the particle or preposition that
reads with a date, as their 1.14 clock stamps do — again a question for a native speaker. The pace explanation's
measuring line writes the end of its phase in brackets in every language, the weekday in front a day or more ahead
(`Measuring until 20 % of the window has passed (Tu 14:00)`).

**The reset clock** (1.15) takes one form in each language — in the status bar, the Quick Pick and the
notifications alike. French, Brazilian Portuguese, Italian, Polish, Dutch and Vietnamese, which until 1.14 wrote a
word for *at* that takes a clock hour only (*à*, *às*, *alle*, *o*, *om*, *lúc*), write a label — `réinit. : lun.
06:00` (a no-break space before the colon), `renovação: 06:00`, `reset: 06:00`, `đặt lại: 06:00` — or, inside a
sentence, brackets (`avant la réinitialisation (06:00)`), as German does, and their examples of
`tokenPace.resetFormat` in the settings follow the bar. A test holds it: none of those words right before a reset
clock, which opens its text or follows a colon or a bracket. The other twenty-one languages keep their forms —
Russian *в* and Czech *v* take a weekday as well.

**A stacked table's label** (1.10). Where the side bar is too narrow for a table's columns and its rows
stack, each cell prints its column's name in front of its value, with the colon the language writes:
*Période :* with a no-break space in French, *范围：* and *範圍：* with the full-width colon in Simplified
and Traditional Chinese, the plain `:` everywhere else, Japanese included. Since 1.11 the page puts one
space after a plain colon and none after a full-width one, whose glyph carries its own blank, so the
gap before the value is one gap in every language.

## Right to left

Arabic, Hebrew and Persian are written from right to left (1.13). Token Pace lays its own page out that
way for them and marks the texts it hands to VS Code, whose own surfaces stay left to right.

**The dashboard is mirrored.** Chosen, the page is laid out from the right — `dir="rtl"` on the page, set
again at a switch without a reload: the sections, their headings and texts start at the right; a table's
first column stands at the right and its figure columns at the left edge, as a right-to-left spreadsheet
puts them, each figure one unit and the digits of equal width, so the units line up; the range chips, the
provider switch, the section tools and the key figures run from the right, and `more ▾` opens toward the
left; the flag stands at the row's left end with its list under it, each language's own name in its own
direction (*Deutsch* left to right inside an Arabic list, *العربية* right to left inside an English one),
its flag at the line's start and the ✓ at its end; the agent tree indents toward the left with its guide
lines at the right, a closed node's triangle points left (◂), and `←` opens a closed node or moves to its
first child while `→` closes it or moves up — the arrow points where the children stand
([The keyboard](agents.md#the-keyboard)); the details panel follows its row; and the quota bars fill from
the right, the elapsed-time mark placed from the right too. What a screen reader reads is unchanged: the
mirror is the stylesheet's, the page's order is the English page's, and its `lang` gives the screen
reader the language's voice.

**What stays left to right, and why.** The charts are not mirrored — Material Design's guidance for
right-to-left layouts lists charts and graphs among the things not mirrored —, so time runs from left to
right in them, as in English: the daily bars with the cost line and their axis, the sparklines, the year strip, which opens
at its newest weeks at the right as in English, the hour strip and the weekday × block grid. Their
captions, legends and hover labels are in the page's direction; the token composition bar, which shows
shares rather than time, is mirrored with the page. Every figure keeps its marks where they belong: an
amount, a percentage, a token count, a duration, an ISO day, a clock time and a name of code — `~25%`,
`⚠ 3.2M`, `~18 h 46 min`, `2026-09-03`, `14:20`, `<$0.01`, `claude-haiku-3-5`, `Claude Code`, and since 1.14 a
project's folder name or pseudonym, `p:8f31c0a4e2b1` — is one left-to-right unit on its line, its mark at its left as in English, and does not break inside at a narrow
width (a unit longer than 24 characters, such as an agent's id or a long path, may). Where the agent tree
has to cut a model's or a project's name at the narrowest width, the name keeps its start and loses its
end, as in English. A range the page writes itself — the range in words at the end of the filter bar, a
budget's period — reads from the right: `2026-08-05 ← 2026-09-03`.

**VS Code's own surfaces stay left to right.** VS Code has no right-to-left layout: the status bar, its
tooltips, the Quick Pick, the notifications and the dialogs lay every text out from left to right, whatever
the display language. So that a right-to-left sentence with a Latin name or a figure in it still reads in its own
order there, Token Pace marks each text it hands to one of those surfaces with invisible Unicode direction
characters: the text becomes a right-to-left paragraph of its own (RLI … PDI) — even when it begins with a Latin name,
as *Claude* does —, and each figure, clock time, day, amount and name inside it one left-to-right unit (LRI … PDI),
so that `~18 h 46 min`, `claude-haiku-3-5` and `12.50 US$` read left to right, each as one unit; an icon at the
start stays outside, at the entry's left edge, where VS Code draws its own. That holds for the status bar's entries
(their text, their name and their tooltip — inside the tooltip's markdown, in each table cell, after a list item's
`-`, inside `**…**`, `_…_` and a link's brackets, since VS Code's hover allows no `dir` attribute), the Quick Pick (its
title, placeholder and every item), the messages and dialogs with their buttons (a dialog's text line by line), the
InputBox's title, prompt and placeholder — never what you type — and the progress notifications. **A text copied from
the status bar or a message may carry invisible direction marks** — one pair around the text, one around each figure
or name in it. In the status bar the bar's glyphs draw from the right as well, fill first
([The status bar](status-bar.md#what-an-entry-is-made-of)). A range in a Quick Pick's line reads from the right, `2026-08-05 ←
2026-09-03`, as on the page and in the tooltip of the totals table's rows. Whether the Quick Pick's filter finds a
text typed across a figure's marks was not tried.

No mark goes where it would be read rather than laid out: into a translation, into the dashboard (the page carries
its own direction), into the markdown document, the summary *Copy Usage Summary* puts on the clipboard, the log, the
diagnostics report, an export or a notification's JSON fields. A status bar entry's accessible name carries none — a
screen reader reads the words in their order; an entry without an accessible name of its own gets the one VS Code
would give it, made from the texts without their marks —, and neither does an accessible name on the dashboard. A
Quick Pick's line, a message and a dialog's button have no accessible name of their own: VS Code gives a screen
reader the text they show, marks included, and whether a screen reader says anything for them was not tried. A
notification's title and text begin with one right-to-left mark instead
([Notifications](notifications.md#what-a-message-holds)).

**The markdown document is plain.** It opens in a text editor, which shows direction characters visibly (VS Code
does since 1.62), so it carries none: each line is laid out by the editor from left to right with the Unicode
bidirectional algorithm inside it — readable, not mirrored. That algorithm turns two things round: in all three
languages a range written with `→` after right-to-left words shows its arrow pointing back at its first day, and in
Arabic and Persian an ISO day after Arabic-script words displays as `05-08-2026` for `2026-08-05`; Hebrew keeps the
day as written. The markdown document and the exports keep `→` in every range; so does a hand-picked range's own name — `2026-08-05 → 2026-09-03`, the range's data in every language,
wherever it is printed —, which the page shows as one left-to-right unit.

**The settings.** VS Code shows Token Pace's settings in the language of its own display — in Arabic only with the
community pack above, never in Hebrew or Persian. Where a setting's description quotes an example of the status bar
between right-to-left words, the example is laid out by the settings page, which can carry no direction mark (a
translation holds none): a lone bar such as “██▁┃▁▁▁▁” draws from the right like the bar itself, while a longer one
that begins with a Latin label, “CC 5h ██▁▁▁▁▁▁ 25% · …”, stays left to right; and the compact tooltip's column
names, Arabic `النافذة | المستخدم | …`, read from the right, while the tooltip's own table keeps its columns from
left to right — the same columns in the same order, drawn the other way round. The descriptions that explain the bar say it by reaching the marker:
fill before it is reserve, fill beyond it is ahead of pace. In an English VS Code with Token Pace in Arabic, Hebrew
or Persian the settings are English and say left and right, while the status bar's bar draws from the right.

**The digits 0–9 and the Gregorian calendar.** Left to itself, `Intl` writes Persian with Persian digits
(`۱٬۲۳۴٬۵۶۷٫۲۵`) and dates in the Solar Hijri calendar — 26 September 2026 is `۴ مهر` —, and Arabic under VS Code's
`ar-eg` or `ar-sa` with Arabic-Indic digits (`١٬٢٣٤٬٥٦٧٫٢٥`). Token Pace pins the digits 0–9 and the Gregorian
calendar for all three — the tag it formats with carries `-u-ca-gregory-nu-latn`, chosen or under `auto` —, so that a
figure reads the same in the status bar, on the dashboard, beside Token Pace's own marks `~`, `⚠`, `≈`, `–` and `%`,
and in an export, which writes `0–9` anyway; and so that *week to date* and *month to date*, which Token Pace counts
in Gregorian weeks and months, carry the days they count: all three write `1,234,567.25`, and Persian writes
26 September 2026 `شنبه 26 سپتامبر`. The first day of the week stays `tokenPace.startOfWeek`'s, Monday by default, in every language: where
your week starts on Saturday or Sunday, set `saturday` or `sunday`.

## How the translations were made

English is the source: every text is written in English first, and the German — the manifest since
1.2, every text since 1.3 — is translated with the code. The twelve languages of 1.9.0 — Français,
Español, Português (Brasil), Italiano, 日本語, 한국어, 简体中文, 繁體中文, Русский, Türkçe, Polski and
Čeština — were translated by AI agents (Claude Opus 5.5) from the English text, with the German as a
second reference, and checked by tests for completeness, placeholders and the marks `~`, `⚠`, `≈` and
`–` — they were **not reviewed by native speakers**. The tests hold every language to the same rules:
every text translated, every placeholder and mark kept, no code, setting or command name translated,
no English sentence left behind, no exclamation mark; they cannot tell a good word from a clumsy one.

In 1.10 the English changed while the code was written — the Prompts section's texts, the models',
sessions' and agents' lines, the settings' bar examples —, and every change went into a ledger of English
changes (the build's `l10n/rekey.json`) which each of the twelve languages worked through: every new text
translated, every reworded one read again, every changed settings sentence recorded afresh. The tests hold
that no text and no settings sentence was skipped — no pending list may exist at the join, and every
settings translation must be fresh. That work, and the decisions on the open questions the 1.9
translations had left per language, was again done by AI agents (Claude Opus 5.5, with a wording pass by
Claude Fable 5.1), not by native speakers.

**The twelve languages of 1.11.0** — Nederlands, Українська, Svenska, Norsk, Dansk, Suomi, हिन्दी, Bahasa
Indonesia, Tiếng Việt, Ελληνικά, Magyar and Română — were each translated whole by an AI agent (Claude
Opus 5.5) from the English text as it stood when 1.11's English was frozen, with the German as a second
reference, and checked by the same tests — for completeness, placeholders, the marks, the examples the
settings quote of the status bar (each language's example is what its bar prints) and the freshness of
every settings sentence — **not by native speakers**. The twelve languages of 1.9 worked through 1.11's
ledger of English changes the same way (Claude Opus 5.5 and Claude Fable 5.1). A reading pass by further
AI agents followed, one per language, none of them a native speaker either; what it found was applied
where the reader named a fact of the language — a gender, a case, what a pronoun refers to — and left
as it was otherwise. The open questions the 1.10 readers left for native speakers are not answered in
1.11 either, and the twelve new languages leave questions of their own: a matter of usage or taste is
not decided by an agent twice.

**In 1.12** the twenty-four languages beyond English and German worked through 1.12's ledger of English changes
(121 entries) in four packages of six, each by an AI agent (Claude Opus 5.5); a reading pass by further AI agents
followed, one per package, none of them a native speaker, and what it found was applied where the reader named a
fact of the language. Every language keeps two words apart — an **alert** is the popup inside VS Code, a
**notification** a message sent to a phone, a chat or an inbox —, and ten of them (Polski, 日本語, 한국어,
Nederlands, Svenska, Norsk, Suomi, Magyar, Українська, Ελληνικά) renamed their Alerts category for it, because its
old name is now the notifications' word: a reader who knew the old name finds the new one in the settings UI's list
of categories. The macOS Keychain's name and its buttons ("Always Allow", "Allow") are written as each agent believed
macOS shows them in the language, not checked on a Mac; Magyar keeps the English labels in quotation marks.

**In 1.13** Arabic, Hebrew and Persian were each translated whole by an AI agent — Claude Fable 5.1 for Arabic, Claude
Opus 5.5 for Hebrew and for Persian — from the English text as it stood when 1.13's English was frozen, with the German
as a second reference, and checked by the same tests, which had learned right to left before a word was written: no
direction mark in a translation, no digit but `0–9`, `←` where the English's `→` shows the reading direction, and
Token Pace's names and code in Latin letters. A reading pass by three further AI agents (Claude Opus 5.5) followed,
one per language, none of them a native speaker; what it found was applied where the reader named a fact of the
language — an agreement, what a word refers to, a word that already names something else among Token Pace's terms —
and left as it was otherwise. Each of the three keeps the alert and the notification apart, as the other languages do.
No language of Token Pace has plural rules: where a count stands alone, Arabic and Hebrew write it as a label with a
colon or with one form of the noun for every count, since Token Pace's texts have no place for Arabic's six plural
forms or Hebrew's dual; Persian writes the singular noun after a numeral, as its grammar does. Arabic and Persian quote
with «…», Hebrew with „…”; the macOS Keychain's buttons are quoted in English in all three. The twenty-four languages
beyond English, German and the three worked through 1.13's ledger of English changes (11 entries) — the three new
languages' names, their own names confirmed, the settings' count of translated languages, and the wording of four
settings and one message: *a VS Code window* in the Keychain setting, the Telegram setting's sentence, the e-mail
check's field names as code, the app-server's setting — in one package by an AI agent (Claude Opus 5.5), and a
further one read them side by side.

**In 1.14** the twenty-seven languages beyond English and German — Arabic, Hebrew and Persian among them for the
first time — worked through 1.14's ledger of English changes (67 entries) in one package by an AI agent (Claude Opus
5.5): per language 64 texts, 13 of them new or reworded — the project filter's words, *(no project)*, *other
projects*, the list separator, the Copy Usage Summary message with project labels —, 47 read again — the clock stamps,
the reset of a full window, nine consent paragraphs re-wrapped to the English's lines — and 4 settings sentences, the
bar's two by reaching the marker among them. A folder's name and a pseudonym are never translated or inflected: the
texts that hold one (*Project {0}: {1}*, *Top project {0}: {1}*, *project filter: {0}*) read with either. A reading
pass by two further AI agents (Claude Opus 5.5) followed — one over all twenty-seven side by side, one over Arabic,
Hebrew and Persian —, none of them a native speaker; it found nothing to change. No German text changed after 1.14's
English was frozen.

**In 1.15** the twenty-seven languages worked through 1.15's ledger of English changes (25 entries) in one package by
an AI agent (Claude Opus 5.5): per language 23 texts — 9 new (the Quick Pick's four project rows, the quota card's two
sentences, the question of *Fetch Quota Now*, its message under `cache` and *Switch to poll*), 11 read again (the six
texts with a reset clock, the measuring line's two, the prompt cache's two expiries and the local estimate's first
hour) and 3 settings sentences translated anew (the attribution values, where *records* is the data's word) —, 621
values in all, and beside them the six languages' two examples of `tokenPace.resetFormat`. The Quick Pick's *No
project: …* and *Other projects: …* rows reuse each language's 1.14 words for *(no project)* and *other projects*.
The quota card's sentences and the question keep `tokenPace.quotaSource` and `auto`, `cache` and `poll` as written in
every language, each value in its language's own quotation marks (Korean turns the colon after “auto” in the
question into a sentence break, the words unchanged); right to left the setting's name and the origin word are one
left-to-right unit each on the page. A reading pass by two further AI agents (Claude Opus 5.5) followed — one over
all twenty-seven side by side, one over Arabic, Hebrew and Persian —, none of them a native speaker; it found nothing
to change. No German text changed after 1.15's English was frozen.

**In 2.0** the twenty-seven languages worked through 2.0's ledger of English changes (43 entries) in one package by
an AI agent (Claude Opus 5.5): per language 40 keys — 23 texts (15 new: the Gemini CLI card's sentence and its
retention sentence, the cache note, the long-context lines, the digest's three-provider sentence, the folded price
footnote, the Data quality lines of the Gemini CLI reader with their singulars, and four parts of the Requests and
Cache hit explanations; 8 reworded and translated anew:
*all providers*, the two sentences that name the three directory settings, the Requests and Cache hit explanations,
two Data quality lines and the Projects note's *session data*) and 17 settings sentences (4 new — `tokenPace.geminiDir`,
the scope value `gemini` and the two `gemini` plan properties —, 12 read again and rewritten where the English
changed, and the store name kept as the English writes it) —, 1080 values in all. *Gemini CLI* and *Gemini* are
product names, never translated or inflected — Finnish, Turkish and Hungarian attach their endings to a noun after
the name or join it with a hyphen (*Gemini CLI -sovellus*, *Gemini CLI-felvétel*) —, and a test holds every value
of the 23 keys whose English names the product to write the name at least as often as the English (Japanese and
Korean name it a second time where the English says *for it*); the store name, *Token Pace — Claude Code, Codex &
Gemini CLI*, is the English in all twenty-eight. `tokenPace.geminiDir`, `GEMINI_CLI_HOME`, `.gemini`, `both` and
`gemini` stand as written. The join left no pending list. A reading pass by two further AI agents (Claude Opus 5.5)
followed — one over all twenty-seven side by side, one over Arabic, Hebrew and Persian —, none of them a native
speaker; four Hebrew values were corrected after it, which had written תגובה for a response where the rest of the
Hebrew texts write תשובה, and a Swedish settings sentence now uses the same word for a session's data as its two
neighbours. No German text changed after 2.0's English was frozen.

**In 2.1** the twenty-seven languages worked through 2.1's ledger of English changes (4 entries) in one package by an
AI agent (Claude Opus 5.5): per language 4 texts, 108 values in all — the first sentence of *Clear Stored Data…*'s
warning, now a text of its own (*The token snapshot is rebuilt from the transcript files that are still on disk.*),
which every language took word for word from its own earlier warning; the lines that say Claude Code deletes its
transcripts and Gemini CLI its chat recordings after 30 days by default, in each language's own word for a
transcript, its 2.0 word for a chat recording and the *by default* of its 2.0 retention sentence; and the quota box's
one-way sentence under the Codex view (*No quota reading yet. You can fetch it from the provider, which asks for
network access first.*), which opens with the two-way sentence's first sentence and keeps its words for fetching, the
provider and network access. *Claude Code* and *Gemini CLI* stand whole in every value, and the test of the product
names holds the two new lines as it holds 2.0's 23 texts and settings sentences. Beside the ledger the same package
wrote seven values in Arabic and Hebrew that settle three questions of earlier versions by a rule the translations
already follow — a native speaker may still overrule them:

* Arabic joins *و* to the Latin name after it, as eleven of its texts did and one did not: in the question of *Fetch
  Quota Now* under `auto`, *Claude Code و Codex* became *Claude Code وCodex*.
* Hebrew counts a request as feminine in the Requests explanation's two texts, since *one* there is one request
  (*בקשה*): *אחד לכל תשובה שנרשמה* became *אחת לכל תשובה שנרשמה* (the second text's *סבב אחד*, a turn, stays).
* Arabic and Hebrew put the count of the two Data quality lines of the Gemini CLI reader — responses with a recorded
  total below input + output, tool calls not counted — in brackets at the end, after the sentence's own colon,
  where a second colon stood: *… محسوبة كما سُجلت: {0}.* became *… محسوبة كما سُجلت ({0}).*, and so on in both
  languages. The page's glue rules take either form — a figure after a label's colon or in brackets stays with its
  words (`LABEL_GLUE_RE`, `BRACKET_GLUE_RE`, 1.14), a bare figure after a word does not —, and the test of the
  languages holds the settled values from the join on, so the old second colon fails it now.

The join left no pending list. A reading pass by two further AI agents (Claude Opus 5.5) followed — one over all
twenty-seven side by side, one over Arabic, Hebrew and Persian —, none of them a native speaker; it found nothing to
change. No German text changed after 2.1's English was frozen.

**In 2.1.1** no text was added or changed in any language. **In 2.1.2** two sentences were added — German written with
the English — and translated in the twenty-seven languages in one package by an AI agent (Claude Fable 5.1), 54
values in all: the warning of *Clear Stored Data…* in a window that does not read the transcripts itself (the 2.1
ledger's n=5), and *Fetch Quota Now*'s message for a provider whose list of quota sources leaves out `poll` (n=6). The
join left no pending list, and a test holds both sentences in every language: n=5 names *Clear Stored Data…* by the
language's own title of the command, n=6 writes `poll` twice. **In 2.1.3** no text was added or changed in any
language: the English, the German and the twenty-seven languages' files are those of 2.1.2.

**Open questions.** Neither the questions the 1.10 readers left for native speakers nor those of 1.11 are answered in
1.12 — one is closed by a fact: VS Code itself writes 受限模式 for Restricted Mode in Traditional Chinese —, and 1.12
leaves questions of its own, per language family. In French, Spanish, Brazilian Portuguese, Italian and Romanian:
whether *used* in the thresholds' sentence reads as consumed, the article or preposition before a clock time, a
participle's agreement, and the words for a chat, a topic and VS Code's secret storage. In Polish, Czech, Russian and
Ukrainian: the words for an alert beside a notification, for a topic and a webhook, the space before an ellipsis, and
whether a failed test message reads as not sent or not delivered. In Dutch, Danish, Swedish and Norwegian: the
notification word and the Alerts category's, the space before an ellipsis, and the verb for a server that accepts a
message. In Finnish and Hungarian: an idiom for *without notice* that shares the notification word's root, the case
for sending to a channel, the register of nominal and passive forms, and the article before a name or a placeholder.
In Japanese, Korean and the two Chinese variants: the words for an alert, a channel, a webhook, a secret and VS Code's
secret storage, and a formula for *without notice* beside the notification word. And in Turkish, Greek, Hindi,
Indonesian and Vietnamese, each of a family of its own here: the words for a webhook, a host, a secret, a cooldown and
a test message, what a pronoun refers to, and the form of a clock time with its weekday. None of them is decided by an
agent.

1.13 answers none of them and leaves its own, again for native speakers; these are the main ones. In Arabic: the words for a reset, a token, the
cache (and the length of its status bar entry), a prompt, a transcript, keeping a cache warm, the lease, a bucket and
an agent's entry; whether the one-letter weekdays read well in a session's name; the singular after a number; the
imperative beside the impersonal form in instructions; the pair for *more* and *fewer*; and the labels of macOS's
Arabic Keychain dialog. In Hebrew: the words for a prompt, a session, the dashboard, a tooltip, idle, the walkthrough,
keeping a cache warm, a reading, the lease, a bucket and a turn; whether the alert's and the notification's words are
distinct enough; nouns or infinitives on buttons; the abbreviations, the hyphen after a prefix letter and the single
quotation marks; the heat map's one letter beside the reset clock's two words; the plural imperative for *see*; and
macOS's Hebrew labels. In Persian: the words for a session, a prompt, the cache, a reset, an agent, VS Code's secret
storage, the lease, a reading, a transcript and the pace; the ezafe; the one-letter weekdays; the status bar's context
entry written as a word; the line breaks of the consent paragraphs; the label for *running for*; and the preposition
before a percentage. In all three: whether the context card's used and limit figures read well as three right-to-left
units. And in the twenty-four: the name of Persian (or Farsi) and of Hebrew in Japanese, Vietnamese, Russian and
Ukrainian, Turkish, Finnish, Indonesian and Italian, the opening of the Telegram setting's sentence, and the possessive
form of a channel's *@name*. None of them is decided by an agent.

1.14 answers none of them either and leaves a few of its own: whether Romanian *la*, Indonesian *pada*, Hindi *पर*,
and Arabic *في*, Hebrew *ב-* and Persian *در* read well before a date and a time; whether Hungarian *-kor* takes a
clock hour only, so that its brackets were needed; Vietnamese *vào* beside *lúc*; the Italian labels for *since*
(*ultima modifica:*, *inizio:*); `、` or `,` between Latin names in Japanese and Chinese; Norwegian *(uten
prosjekt)* beside the Swedish and Danish *no project*; and, in French, Brazilian Portuguese, Italian, Polish, Dutch
and Vietnamese, whether the reset clock's preposition before a weekday and a time should give way to the brackets
the clock stamps use. 1.15 answers that last one by default — the label or the brackets, as German writes them —,
and a native speaker may overrule it.

1.15 answers none of the others and leaves its own: whether French `réinit. :` (an abbreviation's full stop, a
no-break space and a colon) and Brazilian Portuguese `renovação:` read well in the status bar; Polish *Oba* in the
reset format's setting; Norwegian *uten prosjekt* in the Quick Pick's new rows; Romanian *la*, Indonesian *pada*,
Hindi *पर* and Arabic *في*, Hebrew *ב-* and Persian *در* before a clock that may now hold a date, and Hungarian
*-kor* before the reset clock; Arabic `Claude Code و Codex` with a space after *و*; in Persian, whether the quota
card's sentences read well without a verb and the question without *آیا*; in Hebrew, *ייגמר:* before the clock a
window runs out at, and *מספרים* for the attribution setting's *figures*; and in Arabic, the agreement of *حُسب* in
the local estimate. None of them is decided by an agent.

2.0 answers none of them and leaves its own: the word each language chose for Gemini CLI's chat recordings (Hebrew
*רישומי צ׳אט*, not the word for an audio recording); whether the case-free product name reads well in Finnish,
Turkish and Hungarian; the words for the cyan of Gemini CLI's hue (Russian *голубой*, Ukrainian *блакитний*, Hebrew
*תכלת*, Persian *فیروزه‌ای*, Arabic *سماوي*, Turkish *camgöbeği*); in Arabic and Hebrew the label forms with a second
colon (the folded price footnote, the Data quality lines), and in Arabic, Hebrew and Persian the digit *1* before a
noun in a running sentence; in Hebrew the gender of *one* in the Requests explanation; and in Persian the verb's
number after *هر کدام*. None of them is decided by an agent.

2.1 settles three of the questions of 1.15 and 2.0 (above) and closes six by a fact or a rule. *Gemini CLI* stays
free of case endings in Finnish, Turkish and Hungarian, as a product name is. The digit *1* before a noun stays in
Arabic, Hebrew and Persian, as most of each language's singular texts write it (16 of 20 in Arabic and in Hebrew, 20
of 20 in Persian) — a native speaker may change it for the whole language, not text by text. Hebrew keeps *מספרים*
for the attribution's *figures* beside *הנתונים* for its *data*: the English has two words there too. In Persian the
plural verb after *هر کدام* stays — the verb agrees with its plural subject —, and so does the question without
*آیا*, which a written question does without. And the punctuation before the clock a window runs out at stays each
language's own in French, Italian, Polish, Brazilian Portuguese, Dutch and Vietnamese — a label or brackets: both
pass the rule.

Open, for native speakers — 2.1's own and those of 1.15 and 2.0 it neither settles nor closes: the word each language
chose for Gemini CLI's chat recordings; the words for the cyan of Gemini CLI's hue, and Polish *cyjanowa* beside
Czech *azurová* and Korean *청록색*; whether *counted beside fresh input* in the Cache hit explanation reads as *beside*
or as *apart from*; in Arabic and Hebrew the second colon inside the price footnote's fold (*checked later: 11 Gemini
models*), and whether the fetch's *asks for network access* reads as Token Pace asking you or the fetch needing it —
in the two-way sentence and in 2.1's one-way sentence alike; in Hebrew *ייגמר:*, a verb before the clock a window
runs out at, beside a noun; in Persian the quota card's sentences without a verb, and in the one-way sentence whether
the clause after *دریافت کنید،* reads as being about the fetch or about the provider; in Arabic the agreement of
*حُسب* in the local estimate; Polish *Oba*, Brazilian Portuguese *renovação:*, French *réinit. :* and Norwegian *uten
prosjekt*; Romanian *la*, Indonesian *pada*, Hindi *पर*, Arabic *في*, Hebrew *ב-*, Persian *در* and Hungarian *-kor*
before a clock that may hold a date; and in Turkish and Hungarian the case endings that texts of earlier versions
attach to *Claude Code*, *Codex* and *Token Pace* with an apostrophe or a hyphen (*Claude Code'un*, *Claude
Code-nak*), where *Gemini CLI* takes none. None of them is decided by an agent.

**Register.** Each language addresses you as its software does: Ukrainian *ви*, Hindi *आप*, Indonesian
*Anda*, Greek the plural of politeness, Romanian the *dumneavoastră* forms, Hungarian the *Ön* forms
or an impersonal one, Finnish passive and impersonal forms, Vietnamese no pronoun where a sentence can
do without one, and Dutch *je*, Swedish, Norwegian and Danish *du* — the neutral address of software in
those languages, where the formal *u*, *Ni* and *De* would read as distant. Arabic writes Modern Standard
Arabic — commands as verbal nouns, sentences in the passive or an impersonal form where they can do without a
gendered *you*, the masculine imperative where nothing else fits —, Hebrew commands as action nouns or infinitives
and instructions without a gendered second person, and Persian the polite *شما* with plural verbs. The register was
chosen by the agents that translated, from common usage, not verified against a style guide; the twelve languages of
1.9 keep the register they chose then.

**Terms.** "Prompt", the Prompts section's word, is said in the language's own word in Turkish (*istem*)
and in the two Chinese variants (提示词 in Simplified, 提示 in Traditional Chinese); the other nine of 1.9
keep the loanword. Of the twelve of 1.11 three say it in their own word — Finnish *kehote*, Greek
*προτροπή*, Vietnamese *lời nhắc* —; the other nine keep the loanword. Of the three of 1.13 Arabic says it in its
own word (*الموجّه*), Hebrew and Persian keep the loanword. A key's name in a sentence —
Enter, Ctrl+Enter — is, in the twelve languages of 1.9, the language's prose word (*Entrée*, *Intro*,
*Invio*, *Eingabe*), not a key label of VS Code's; the twelve languages of 1.11 write the label as VS
Code shows it in every language — `Enter`, `Ctrl+Enter`, `⌘+Enter` —, with the language's word for
"key" around it where a sentence needs one, so that no prose name is introduced that no native speaker
has checked; the three of 1.13 write it the same way. VS Code's own terms are VS Code's words (1.12): Turkish writes *Uzantı Konağı* for the extension host
and *Kısıtlı Mod* for Restricted Mode, Traditional Chinese 延伸模組 for an extension, 延伸主機 for the extension host
and 受限模式 for Restricted Mode — as VS Code's language packs for them do.

A wrong or clumsy word is a bug — please report it on the
[issue tracker](https://github.com/mfvdp/VS-Code_Token-Usage/issues), with the language, the text you
saw and where you saw it (the status bar, a section of the dashboard, a dialog).

## Adding a language

A language is a registry entry, four part files, a manifest translation and a freshness record, held
to the same tests as every other — see [Building and testing](development.md#translating).
