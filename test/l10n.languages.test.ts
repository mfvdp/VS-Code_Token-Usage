// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * 1.9 B3: the frame every language is measured by.
 *
 * Twelve languages beyond English and German are translated by AI agents, in parallel, from the
 * English source with the German as a second reference (l10n/TRANSLATING.md), and no native speaker
 * reads them. What a machine can check is checked here, the same thirteen rules for every language
 * whose files are on disk — German among them, whose own rules (no informal „du", „Token" not
 * „Tokens") stay in its own tests:
 *
 *   T1  the keys: the bundle's are the extracted t() keys, the manifest's are package.nls.json's in its order
 *   T2  the parts: the four part files, each with exactly the German part's keys
 *   T3  the placeholders: every {n} of the key, as often
 *   T4  the marks: ~ ⚠ ≈ – % × → · as often as the key (the manifest: ~ ⚠ ≈ –); in a language written right to
 *       left → and ← count as one mark (1.13)
 *   T5  the code: backtick spans, tokenPace ids, codicons, command targets; in the manifest also the
 *       setting links, command links, fences, paragraphs and JSON examples
 *   T6  the page's words carry no markup character
 *   T7  the tone: no exclamation mark
 *   T8  the tables: a header row keeps its pipes
 *   T9  no English left, proper names and code excepted (SAME_IN_EVERY_LANGUAGE), a key's own field ids too
 *       (FIELD_IDS_OF_A_KEY — empty since 1.13 B3: the one key it held writes its ids as code)
 *   T10 the registry: every file names a shipped language; the language names translated (or written
 *       as the English where LANGUAGE_NAME_AS_ENGLISH says the language writes them so), the native
 *       names and the product's name as they are
 *   T11 the English quotes: the keep-warm consent quotes the terms and the line verbatim, and a
 *       quoted {n} stays between quotation marks
 *   T12 the freshness of the manifest's translations (scripts/nls-sources.mjs --check)
 *   T13 the heat map's weekday words fit their column: four characters at most — counted as a reader
 *       sees them, in grapheme clusters (1.11 A3)
 *   T14 the pending list (1.10 B1): its keys in today's English, the ledger applied to its end, none
 *       for German, none at all once PENDING_ALLOWED is false
 *   T15 the bar's examples (1.10 B3): every example a setting quotes is what the status bar prints for the fixture
 *   T16 the direction (1.13 A4): no bidi control, no digit of another script, no presentation form, placeholders as {n}
 *   T17 the wraps (1.14 B3): a hard-wrapped value keeps the English's line count, each line at most HARD_WRAP_MAX (100)
 *       characters; a paragraph value and a manifest value with a line break inside a paragraph keep the line count
 *
 * 1.10 B1: the English changes while 1.10's code is written, and each change is an entry of the
 * re-key ledger (l10n/rekey.json), which scripts/l10n-rekey.mjs applies to every language's files.
 * What a language has not translated yet is on its pending list (l10n/pending/<id>.json), and while
 * PENDING_ALLOWED is true the rules read that list: a key listed `translate` may be absent (T1, T2 —
 * t() shows the English, on the build branch only), a manifest key on the list stays out of the rules
 * that compare a value with today's English (T3, T4, T5, T7, T9: its value is the English, or a
 * translation of the English before the change), and nls-sources.mjs --check calls it pending, not
 * stale (T12). The ledger's own test replays the entries on the tree they start from
 * (l10n/rekey-base.json) and asks for today's key sets: an English change without its entry fails.
 * At the join (1.10 P20) PENDING_ALLOWED is false, and every rule holds every key again.
 *
 * 1.11 A3: twelve more languages are written from the frozen English — Ukrainian, Greek and Hindi in scripts of their
 * own, Swedish and Finnish with their own quotation marks, Hindi with weekday words longer in code points than on the
 * screen. Each rule that would misjudge one of them was taught once, for every language, before a single one was
 * written: NON_LATIN names every language of another script, T13 counts grapheme clusters, a ” may open and a » close
 * a quotation, T4 counts the marks of the NFC form (the Greek ano teleia, U+0387, is the separator · there) and names
 * the ano teleia itself, and T10 lets a language name the ledger has just added be absent while it is pending and a
 * name equal to the English stand where LANGUAGE_NAME_AS_ENGLISH says the language writes it so. The ledger started
 * again at 1.10.0's release commit (l10n-rekey.mjs --start b89ff43), and PENDING_ALLOWED was true until 1.11's join
 * (P8 set it false).
 *
 * 1.12 E1 (P1): the English changes again while 1.12's code is written, for all twenty-four languages at once: the ledger
 * started at 1.11.0's release commit (l10n-rekey.mjs --start d39c2df) with a list at cursor 0 for each, and
 * PENDING_ALLOWED was true until 1.12's join (P10 set it false). Before a single 1.12 text is written, T9 learned the
 * names those texts carry (NAMES_OF_1_12) and to read a name of several words across a line break (D4), and
 * SESSION_NAME_KEYS lists the keys whose placeholder receives a session's name — held to the code by a scan of every t()
 * call and named in the brief (D10).
 *
 * 1.13 E1, A4 (P1): Arabic, Hebrew and Persian are written right to left, and the frame learned them before a single
 * value was written, each rule once, for every language: T16 holds the direction — no bidi control in a value (the
 * isolates are the code's, never the translation's), no digit of another script, no Arabic presentation form, a
 * placeholder only as {n} with ASCII digits; NON_LATIN gains ar, he and fa; T4 counts → and ← as one mark in a language
 * RTL_LANGUAGES names (read from the registry's languageDir); RESET_CLOCK_KEYS lists the keys whose placeholder receives
 * a reset clock that may carry a weekday, held to the code by a scan; the kept-names guard reads its seventeen
 * notification texts from a literal of history (NOTIFY_TEXT_KEYS_1_12). The ledger started at 1.12.0's release commit
 * (l10n-rekey.mjs --start a09a405) with a list at cursor 0 for each of the twenty-four, and PENDING_ALLOWED was true
 * until 1.13's join (P7 set it false). 1.13 B3 (P6): the e-mail channel's setup hint writes its field ids in
 * backticks, which PROTECTED takes out and T5 holds, so FIELD_IDS_OF_A_KEY is empty — the declaration, its guard and
 * its history stay.
 *
 * 1.14 E1, B2, B3 (P1): the ledger started at 1.13.0's release commit (l10n-rekey.mjs --start c036c7c) with a list at
 * cursor 0 for each of the twenty-seven — Arabic, Hebrew and Persian among them for the first time —, and
 * PENDING_ALLOWED was true until 1.14's join (P8 set it false). T17 holds the hard wraps the brief has asked for since
 * 1.12 — a value keeps the English's lines, each within HARD_WRAP_MAX —, which no test held before: the three German
 * values that missed it are re-wrapped with the rule, and the consent keys a language of 1.9–1.11 wrapped otherwise
 * stand on every list for review (the ledger's first entries), exempt from T17 while listed and held to it at the join.
 * CLOCK_STAMP_KEYS lists the keys whose placeholder receives a clock stamp that may carry a date (`2026-09-26 14:20`),
 * held to the code by the reset-clock scan, now one scan with a spec per kind of clock (CLOCK_SCAN) that also follows a
 * clock into a function's parameter. 1.14 A4 (P5): PROJECT_LABEL_KEYS lists the keys whose placeholder receives a
 * project's label — a folder's name or the pseudonym `p:8f31c0a4e2b1` —, held to the code by the same scan with the
 * label's spec and the fields it is written into.
 *
 * Every rule is a function over the files of one language, so it runs over the repository's files
 * and — each once with the mutation it exists to catch — over a synthetic language written into a
 * temporary directory: a copy of the German under another id (a Latin-script language), a
 * pseudo-translation of the English that turns every word into 語 and keeps everything the rules
 * hold (a language of another script), and — since 1.11 — the same pseudo-translation with every
 * word शुक्र under `hi` (a script whose weekday words are longer in code points than on the screen), and — since
 * 1.13 — the same with every word كلمة and every → turned ← under `ar` (a script written right to left; the pseudo-RTL
 * bundle of test/helpers/nls.ts). Each passes every rule before it is broken. No file outside
 * the repository and the test's own temporary directories is touched; nothing is sent anywhere.
 */

import { strict as assert } from 'node:assert'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { budgetRows } from '../src/budget'
import { readTimeConfig, sanitize } from '../src/config'
import { KEEP_WARM_TERMS_PASSAGE, KeepWarmConsent } from '../src/consent'
import { BIDI_CONTROLS, stripBidi } from '../src/bidi'
import { setBundle, setDir, setLang, setLocale } from '../src/i18n'
import { KEEP_WARM_LINE } from '../src/keepWarm'
import { intlTag, isLanguageId, LANGUAGE_IDS, languageDir, languageEntry, languageName, LANGUAGES } from '../src/languages'
import type { StatsCtx } from '../src/stats'
import { buildItems, makeContext, UsageSource } from '../src/statusText'
import type { MementoLike } from '../src/storage'
import { formatReset, weekdayWords } from '../src/time'
import { emptyBucket, QuotaState, QuotaWindow } from '../src/types'
import { CLDR_HOLDS, CLDR_SKIP } from './helpers/cldr'
import {
  ARAB_WORD, frameKeptNames, KEPT_WORDS, LANGUAGE_NAME_AS_ENGLISH, LATIN_LETTERS, namePattern, protectedPattern, pseudoRtl, pseudoRtlBundle,
  pseudoText, reEsc, ROOT,
} from './helpers/nls'

// ---------------------------------------------------------------------------
// The words that stay the same in every language (T9)
// ---------------------------------------------------------------------------

/**
 * T9's false positives the translation packages reported, added at the join of group L (1.9 B5: the lead's 23860f6
 * after the ja merge, confirmed by P19 over all twelve reports) — each named in the brief (TRANSLATING.md, T9), which
 * the brief's test holds. The reports were these three words, all from the languages of another script, where three
 * Latin words in a row fail T9 (ja, ko, zh-cn, zh-tw, ru); fr, es, pt-br, tr, pl and cs reported none. Italian reported
 * one in `config.budgets.description` — "uno per scope × period × unit", 'per' being Italian too — and rephrased it: no
 * entry for it, since 'scope', 'period', 'unit' and 'per' are English words T9 has to go on catching, and no narrower
 * rule tells the Italian 'per' from the English one.
 */
export const ADDED_AT_THE_JOIN: ReadonlyArray<readonly [string, string]> = [
  ['codex app-server', 'the literal command Token Pace starts — the bundle key "• Codex — the local …codex app-server… is started …", config.codexQuotaSources.enum.poll, config.codexAppServer.mode.enum.oneShot and .persistent (ja, ko, zh-cn, zh-tw, ru)'],
  ['paceWarn', 'a contributed theme colour id — config.colorMode.enum.theme lists `tokenPace.paceOk / paceWarn / paceAhead / stale` (ja, ko, zh-cn, zh-tw, ru)'],
  ['paceAhead', 'a contributed theme colour id — config.colorMode.enum.theme, as paceWarn'],
]

/**
 * 1.12 E1 rule 2 (P1): the names 1.12's texts carry — the credentials cascade's (B), the notifications' channels and
 * protocols (C) —, added before a single one of those texts is written, each with its reason: without them T9 reads them as
 * English left (in a language of another script a run of three Latin words — `Microsoft Teams` beside one more name is
 * three; in a Latin one four of the key's words in a row). A package whose English names another adds it here, named,
 * with its reason (§3 E1 rule 2); the brief's 1.12 section names every one.
 */
export const NAMES_OF_1_12: ReadonlyArray<readonly [string, string]> = [
  ['CLAUDE_CODE_OAUTH_TOKEN', 'an environment variable\'s name — the credentials cascade\'s first source (§3 B1)'],
  ['Secret Service', 'freedesktop\'s service, the store Linux\'s `secret-tool` reads (§3 B1, §7 Q8)'],
  ['secret-tool', 'a command\'s name (libsecret\'s tool on Linux)'],
  ['Slack', 'a service\'s name — a webhook preset (§3 C1)'],
  ['Discord', 'a service\'s name — a webhook preset (§3 C1)'],
  ['Microsoft Teams', 'a product\'s name — a webhook preset (§3 C1)'],
  ['Mattermost', 'a service\'s name — a webhook preset (§3 C1)'],
  ['Rocket.Chat', 'a service\'s name — a webhook preset (§3 C1)'],
  ['Telegram', 'a service\'s name — a channel (§3 C1)'],
  ['ntfy', 'a service\'s name, written in lower case — a channel (§3 C1)'],
  ['BotFather', 'Telegram\'s bot that makes a bot and its token — a name (§3 C1)'],
  ['SMTP', 'a protocol\'s name — the e-mail channel (§3 C10)'],
  ['STARTTLS', 'a protocol command\'s name — the e-mail channel\'s security (§3 C10)'],
]

/**
 * 1.12 O2 (the lead, at O2's merge — §0b.7: an exception is never a package's): a key that names a setting's fields by
 * their ids keeps those ids in English in every language, as the ledger's why says (n=95, P9 — §3 C13) — a language of
 * another script lists them between its own separators (ja 「host、user、from、to」, ru «host, user, from и to»), a run
 * of Latin words T9's second rule read as English left: O2 reported it for ja, ko, zh-cn, zh-tw and ru, and O4's uk, el
 * and hi would follow. Held per key — `[key, ids, reason]`: T9 takes the ids out of that key and its value alone, so
 * that the ids stay English words it catches everywhere else (SAME_IN_EVERY_LANGUAGE would take them out of every text).
 *
 * History: 1.12 held one key here — "Set host, user, from and to in tokenPace.notifications.email first." with
 * `host`, `user`, `from`, `to` (1.12's lead fix 685164b). Retired by 1.13 B3 (P6, §7a Q17): the key writes the ids as
 * code — "Set `host`, `user`, `from` and `to` in tokenPace.notifications.email first." —, which PROTECTED takes out and
 * T5 holds verbatim, so the list is empty. The declaration and its guard stay for a later key of the same kind; an entry
 * is the lead's, at a merge, never a package's (§0b.14).
 */
export const FIELD_IDS_OF_A_KEY: ReadonlyArray<readonly [string, ReadonlyArray<string>, string]> = []

/**
 * T9's exceptions, each with its reason: a word of this list is taken out of the key and the value
 * before they are compared, so keeping it in English is no "English left". Owned by 1.9 P3; the lead
 * extends it at the join (P19) for a false positive a translation package reports — never a package
 * itself (§0b.7): ADDED_AT_THE_JOIN. Case matters: `Windows` is the operating system, `windows` the quota's.
 */
/** T10: the manifest keys that hold the product's name — the English in every language (2.0 P7: T9 lets them be). */
export const PRODUCT_NAME_NLS_KEYS: readonly string[] = ['displayName', 'command.category']

export const SAME_IN_EVERY_LANGUAGE: ReadonlyArray<readonly [string, string]> = [
  // The product names of the brief (TRANSLATING.md, "Never translated").
  ['Token Pace', 'the product\'s name'],
  ['Claude Code', 'a product\'s name'],
  ['Claude', 'a product\'s name'],
  ['Codex', 'a product\'s name'],
  // 2.0 P1 (§0c, §3 3.0 (e)): the third provider's names — "Gemini CLI" before "Gemini", as "Claude Code" before "Claude".
  ['Gemini CLI', 'a product\'s name (2.0: the third provider)'],
  ['Gemini', 'a product\'s name (2.0: the third provider in prose)'],
  ['Anthropic', 'a company\'s name'],
  ['OpenAI', 'a company\'s name'],
  ['ChatGPT', 'a product\'s name'],
  ['Visual Studio Code', 'a product\'s name'],
  ['VS Code', 'a product\'s name'],
  ['Open VSX', 'a registry\'s name'],
  ['GitHub', 'a service\'s name'],
  ['WSL', 'a product\'s name (Windows Subsystem for Linux)'],
  ['Windows', 'an operating system\'s name'],
  ['macOS', 'an operating system\'s name'],
  ['Linux', 'an operating system\'s name'],
  // Abbreviations every language writes the same.
  ['API', 'an abbreviation written so in every language'],
  ['USD', 'a currency code'],
  ['CSV', 'a file format\'s name'],
  ['JSON', 'a file format\'s name'],
  ['TTL', 'the cache\'s time-to-live as Anthropic writes it (`1 h TTL` is a fixed form, §3 A5)'],
  ['ID', 'an abbreviation written so in every language'],
  ['HTTP', 'a protocol\'s name'],
  ['TLS', 'a protocol\'s name'],
  ['OAuth', 'a protocol\'s name'],
  ['CLI', 'an abbreviation written so in every language'],
  ['P90', 'a statistic\'s name (the 90th percentile)'],
  ['CV', 'a statistic\'s name (the coefficient of variation)'],
  ['ctx', 'the context figure\'s short label'],
  // The units and suffixes of the fixed forms (§3 A5: `2 h 14 min`, `4 m 10 s`, `12.5K`).
  ['min', 'a unit of the fixed forms'],
  ['h', 'a unit of the fixed forms'],
  ['d', 'a unit of the fixed forms'],
  ['m', 'a unit of the fixed forms (`4 m 10 s`, countdownText)'],
  ['s', 'a unit of the fixed forms'],
  ['K', 'a suffix of the fixed forms'],
  ['M', 'a suffix of the fixed forms'],
  ['G', 'a suffix of the fixed forms'],
  ['Quick Pick', 'VS Code\'s name for the list, kept as shipped (the German says „Quick Pick" too)'],
  // 1.9 P3: found by running the rule over German, or certain for every language.
  ['CC', 'the status bar\'s short label for Claude Code (adapters `shortLabel`) — notation, quoted in the manifest\'s examples'],
  ['CDX', 'the status bar\'s short label for Codex (adapters `shortLabel`) — notation'],
  ['Pro', 'a plan\'s name as the providers write it (config.planName\'s examples)'],
  ['Max', 'a plan\'s name as the providers write it (config.planName\'s examples)'],
  ['Team', 'a plan\'s name as the providers write it (config.planName\'s examples)'],
  ['Plus', 'a plan\'s name as the providers write it (config.planName\'s examples)'],
  // 1.9 B5: the join's false positives (above).
  ...ADDED_AT_THE_JOIN,
  // 1.11 L3 (the lead, at the merge — ADDED_AT_THE_JOIN): VS Code's command title, kept in English where VS Code has no
  // language pack for the reader's language (uk, el; hi), so that the Command Palette shows the title the sentence names.
  ['Configure Display Language', 'a command title of VS Code, kept in English where VS Code has no pack for the language'],
  // 1.12 P1 (§3 E1 rule 2): the names 1.12's texts carry (above).
  ...NAMES_OF_1_12,
]

/**
 * The languages written in another script than Latin (T9's second rule): their values may keep no
 * run of three Latin words. Every other language of the registry is written in Latin script.
 * 1.11 A3 rule 1: Ukrainian (Cyrillic), Greek and Hindi (Devanagari) joined before they were written;
 * Vietnamese is written in Latin letters (LATIN_LETTERS spans its U+1E00–U+1EFF), so T9's Latin rule
 * holds it. A test holds this set to the scripts of the registry's native names.
 * 1.13 A4 rule 2 (P1): Arabic, Hebrew and Persian join before they are written (NEW_IN_1_13) — the Arabic script
 * and the Hebrew one, written right to left.
 */
export const NON_LATIN: ReadonlySet<string> = new Set(['ja', 'ko', 'zh-cn', 'zh-tw', 'ru', 'uk', 'el', 'hi', 'ar', 'he', 'fa'])

/**
 * 1.13 §2.1: the three new languages' native names, in the collect row's order (after `ro`) — by code point, NFC: ar
 * U+0627 0644 0639 0631 0628 064A 0629, he U+05E2 05D1 05E8 05D9 05EA, fa U+0641 0627 0631 0633 06CC (FARSI YEH, not
 * the Arabic U+064A); a test pins them. Beside the registry until P2 adds the entries (as 1.11 P1's NEW_IN_1_11): the
 * NON_LATIN test reads the scripts from them, and RTL_LANGUAGES falls back to their ids while src/languages.ts has no
 * languageDir.
 */
export const NEW_IN_1_13: ReadonlyArray<readonly [string, string]> = [['ar', 'العربية'], ['he', 'עברית'], ['fa', 'فارسی']]

/**
 * 1.13 A4 rules 2–3: the languages written right to left — read from the registry (src/languages.ts `languageDir`),
 * never a literal of the frame's own. T4 counts → and ← as one mark in these languages. (1.13 P1 read NEW_IN_1_13's ids
 * while the registry had no languageDir; 1.13 P2 exported it and retired that fallback with RTL_FROM_REGISTRY.)
 */
export const RTL_LANGUAGES: ReadonlySet<string> = new Set(LANGUAGE_IDS.filter((id) => languageDir(id) === 'rtl'))

/**
 * T5: a backtick span of the manifest that is words, not code — a formula spelled in words or a
 * label the page shows translated. A translation may put these into its own words (the German does,
 * since 1.2); every other span is a setting's value, a key or a command and stays as it is.
 */
export const NLS_SPANS_READ_AS_WORDS: ReadonlyArray<readonly [string, string]> = [
  ['ratio = (used ÷ limit) ÷ (elapsed ÷ window)', 'the pace formula in words (config.pace.*)'],
  ['used % − elapsed %', 'the tolerance formula in words (config.pace.sensitivity)'],
  ['ratio 1.12', 'a value of the formula, in its words (config.pace.tolerancePoints)'],
  ['elapsed ≈ 0', 'the formula\'s edge case in words (config.pace.minElapsedPercent)'],
  ['subagents', 'the chart chip\'s label as the page shows it (config.chart.modelStyle) — the page translates it'],
  // 1.9 B5 (P19): two spans every translation package reported — each quotes a text the extension shows translated.
  ['plan Max 20x (as configured)', 'the configured plan as the tooltip names it — the runtime string \'plan {0} (as configured)\', translated (config.planName) — all twelve packages reported it'],
  ['other', 'the chart band\'s label as the page shows it — the bundle key \'other\', translated (config.chart.modelStyle) — reported by ko'],
]

/**
 * 1.10 B1: whether a language may carry pending keys — the ones l10n/pending/<id>.json lists, which the English
 * changes of 1.10's code packages left for the language's own package (scripts/l10n-rekey.mjs). True from 1.10 P1
 * until the join; P20 set it false (the twelve language packages merged, every list deleted), and from then on no
 * pending file may exist (T14) and every rule holds every key. The next version's first English change turns it true
 * again together with `l10n-rekey.mjs --start`.
 * 1.11 P1: true again — `l10n-rekey.mjs --start b89ff43` started 1.11's ledger with a list at cursor 0 for each of the
 * twelve 1.10 languages; 1.11's join (P8) sets it false. test/languages.test.ts's join test reads this line.
 * 1.11 P8: false — group N wrote the twelve new languages whole, group O worked the twelve 1.10 lists to the ledger's end
 * and deleted them; no list is left, and every rule holds every key of all twenty-four languages and German again.
 * 1.12 P1: true again — `l10n-rekey.mjs --start d39c2df` (the 1.11.0 release) started 1.12's ledger with a list at cursor
 * 0 for each of the twenty-four languages beyond English and German (every one has its files since 1.11's join); 1.12's
 * join (P10) sets it false. test/languages.test.ts's join test reads this line.
 * 1.12 P10: false — group O (O1–O4, six languages each) worked the twenty-four lists to the ledger's end (121 entries) and
 * deleted them; no list is left, and every rule holds every key of all twenty-four languages and German again.
 * 1.13 P1: true again — `l10n-rekey.mjs --start a09a405` (the 1.12.0 release) started 1.13's ledger with a list at cursor
 * 0 for each of the twenty-four languages beyond English and German (Arabic, Hebrew and Persian have no files and are
 * never on the ledger: their packages write them whole); 1.13's join (P7) sets it false. test/languages.test.ts's join
 * test reads this line.
 * 1.13 P7: false — group N wrote Arabic, Hebrew and Persian whole from the frozen English, and O1 worked the twenty-four
 * lists to the ledger's end (11 entries) and deleted them; no list is left, and every rule holds every key of all
 * twenty-seven languages and German again.
 * 1.14 P1: true again — `l10n-rekey.mjs --start c036c7c` (the 1.13.0 release) started 1.14's ledger with a list at cursor
 * 0 for each of the twenty-seven languages beyond English and German — Arabic, Hebrew and Persian among them for the
 * first time: every one has its files since 1.13's join, and a language of 1.13 is on the ledger from 1.14 on; 1.14's
 * join (P8) sets it false. test/languages.test.ts's join test reads this line.
 * 1.14 P8: false — O1 worked the twenty-seven lists to the ledger's end (67 entries) and deleted them; no list is left,
 * and every rule holds every key of all twenty-seven languages and German again — T17's wraps among them, which the
 * consent keys' entries (n=1–9) exempted while they were listed.
 * 1.15 P1: true again — `l10n-rekey.mjs --start 1339323` (the 1.14.0 release) started 1.15's ledger with a list at cursor
 * 0 for each of the twenty-seven languages beyond English and German; its first six entries (n=1–6, `review`) put the six
 * reset-clock keys of fr, pt-br, it, pl, nl and vi's one form (RESET_FORM_LANGUAGES_1_15) on every list. 1.15's join
 * (P6 (a)) sets it false. test/languages.test.ts's join test reads this line.
 * 1.15 P6 (a): false — O1 worked the twenty-seven lists to the ledger's end (25 entries) and deleted them; no list is
 * left, and every rule holds every key of all twenty-seven languages and German again — the six languages' one reset form
 * (RESET_FORM_PREPOSITIONS_1_15) and the quota source's literals (QUOTA_SOURCE_LITERALS_1_15) among them.
 * 2.0 P1: true again — `l10n-rekey.mjs --start 45475e5` (the 1.15.0 release) started 2.0's ledger with a list at cursor
 * 0 for each of the twenty-seven languages beyond English and German; 1.15's 25 entries stay in the history at 45475e5
 * (base 1339323). 2.0's join (P10 (a)) sets it false. test/languages.test.ts's join test reads this line, and so does
 * `l10n-rekey.mjs --check`: while it is false, a list on disk is a problem (exit 1).
 * 2.0 P10 (a): false — O1 worked the twenty-seven lists to the ledger's end (43 entries, base 45475e5) and deleted them;
 * no list is left, and every rule holds every key of all twenty-seven languages and German again — the 2.0 product names
 * (PRODUCT_NAMES_2_0) among them. `l10n-rekey.mjs --check` now exits 1 for a list left on disk, and
 * `nls-sources.mjs --check --strict` is the gate again.
 * 2.1 P1: true again — `l10n-rekey.mjs --start 386c50c` (the 2.0.0 release) started 2.1's ledger with a list at cursor
 * 0 for each of the twenty-seven languages beyond English and German; 2.0's 43 entries stay in the history at 386c50c
 * (base 45475e5). 2.1's join (P6 (a)) sets it false. test/languages.test.ts's join test and `l10n-rekey.mjs --check`
 * read this line.
 * 2.1 P6 (a): false — O1 worked the twenty-seven lists to the ledger's end (4 entries, base 386c50c) and deleted them;
 * no list is left, and every rule holds every key of all twenty-seven languages and German again — the 2.1 product names
 * (PRODUCT_NAMES_2_1: Claude Code in the ledger's n=2, Gemini CLI in n=3) and the seven settled values (SETTLED_2_1)
 * among them. `l10n-rekey.mjs --check` exits 1 for a list left on disk, and `nls-sources.mjs --check --strict` is the
 * gate again.
 */
export const PENDING_ALLOWED: boolean = false

/**
 * 1.11 A3 rule 11 (b): a language name a language writes as the English does — `[id, English name, reason]`. T10
 * refuses a translation of a language name equal to its English, except by this list; test/languages.test.ts's German
 * check takes the same list. Owned by 1.11 P1; the join (P8) extends it for a package's report, each with its reason,
 * never a package itself. Kept in test/helpers/nls.ts, which both tests import (a test file imported by another would
 * run its tests twice).
 */
export { LANGUAGE_NAME_AS_ENGLISH }

/**
 * 1.12 D10 (RL-brief-1, P1): the t() keys with a placeholder that receives a session's name — `[key, placeholder, form]`.
 * `full` is the name the Agents tree gives a session, beginning with the word for session: `sessionName` ("Session Tue
 * 14:20 · 9d0eb37a"), or `sessionIdName` ("Session 9d0eb37a") where the session has no first line; `short` is
 * `sessionShortName` ("Tue 14:20 · 9d0eb37a", 1.11's pre-freeze fix), for the Records, whose key says "session" itself.
 * 1.11's Review L found what a translation does wrong here — a word for session written before a full name (it reads
 * twice), an adjective or a pronoun that does not agree with the language's word for session (el), a case ending that
 * cannot attach to a placeholder (ru, cs, pl, uk) —, and no pattern judges gender or case (§7a Q27: no rule, a list): the
 * brief names every key of this list ("Session names and product names in placeholders"), and a test finds the list's
 * keys by the calls whose arguments carry a name (SESSION_NAME_CARRIERS). A package that adds such a key adds it here and
 * says so in its ledger `why`.
 */
export const SESSION_NAME_KEYS: ReadonlyArray<readonly [string, string, 'full' | 'short']> = [
  // keepWarmHost.ts, the keep-warm countdown: the tooltip and the screen reader's label (1.11 R4: el's gender; R8: the case
  // after a placeholder, ru and cs).
  ['Token Pace will type “{0}” into the terminal that runs {1} and press Enter, so that its prompt cache stays warm. Click to cancel.', '{1}', 'full'],
  ['Keep-warm line for {0} in {1} seconds, press to cancel', '{0}', 'full'],
  // statusText.ts, the prompt-cache entry's screen-reader label (1.11 R8: the case after a placeholder, ru and uk).
  ['Prompt cache of {0} cools in {1}', '{0}', 'full'],
  ['Prompt cache of {0} cools in {1}, and {2} more', '{0}', 'full'],
  ['Prompt cache of {0} cools in about {1} (estimated)', '{0}', 'full'],
  ['Prompt cache of {0} cools in about {1} (estimated), and {2} more', '{0}', 'full'],
  // cacheWatch.ts, a session's prompt-cache line — the card and the entry's tooltip (found by P1's scan, beyond the six
  // Review L named).
  ['{0} · prompt cache warm · cools in {1} (1 h TTL)', '{0}', 'full'],
  ['{0} · prompt cache warm · cools in ~{1} (1 h TTL, estimated from the transcript)', '{0}', 'full'],
  ['{0} · prompt cache cools in {1} (1 h TTL)', '{0}', 'full'],
  ['{0} · prompt cache cools in ~{1} (1 h TTL, estimated from the transcript)', '{0}', 'full'],
  ['{0} · prompt cache cold since {1} (1 h TTL)', '{0}', 'full'],
  ['{0} · prompt cache cold since ~{1} (1 h TTL, estimated from the transcript)', '{0}', 'full'],
  // textViews.ts, the Records' Quick Pick lines (1.11 B2, the pre-freeze fix).
  ['Longest session {0}: {1}', '{0}', 'short'],
  ['Largest session {0}: {1}', '{0}', 'short'],
]

/**
 * 1.12 D10 rule 2: where a session's name reaches a t() argument — `[file, expression, form, where the name comes from]`.
 * No t() call takes `sessionName(…)` or `sessionShortName(…)` itself: the name is made once and carried in a field, and
 * these are the expressions a call passes it by. The test scans every t() call of src/ — and every tr() call of the page
 * (1.12 R1-F5: SESSION_NAME_PAGE_FIELDS) — with the TypeScript parser: a call
 * whose argument holds one of these expressions (in its file), or a call of the three name functions, is a key of
 * SESSION_NAME_KEYS, and every key of the list is found so. The name functions' own call sites are pinned beside it
 * (SESSION_NAME_SOURCES): a new one is a name that may reach a t() argument by another expression.
 */
export const SESSION_NAME_CARRIERS: ReadonlyArray<readonly [string, string, 'full' | 'short', string]> = [
  ['src/keepWarmHost.ts', 'c.name', 'full', 'the countdown\'s `name`, a CacheWatchEntry\'s (cacheWatch.ts)'],
  ['src/statusText.ts', 'first.name', 'full', 'the first CacheWatchEntry\'s `name` (cacheWatch.ts)'],
  ['src/cacheWatch.ts', 'e.name', 'full', 'a CacheWatchEntry\'s `name` — `sessionName`, or `sessionIdName` without a first line'],
  ['src/textViews.ts', 's.name', 'short', 'a SessionRecord\'s `name` (stats.ts `words.sessionName`, which viewModel.ts binds to `sessionShortName`)'],
]

/**
 * 1.12 D10 rule 2: the calls of the name functions in src/ — `[file, callee, count]`, the definitions and comments not
 * counted. As a grep: grep -rnoE "\b(sessionName|sessionShortName|sessionIdName)\(" src --include=*.ts, less the three
 * `function` lines and the comments. Each call's name goes where the comment says; a new call is a name to trace.
 */
export const SESSION_NAME_SOURCES: ReadonlyArray<readonly [string, string, number]> = [
  // sessionName's own fallback, and the Agents tree's session row (`label`, `fullLabel`, `idName`: markup, no t()).
  ['src/agentTreeBuild.ts', 'sessionIdName', 2],
  ['src/agentTreeBuild.ts', 'sessionName', 1],
  // A CacheWatchEntry's `name` — SESSION_NAME_CARRIERS' c.name, first.name and e.name.
  ['src/cacheWatch.ts', 'sessionIdName', 1],
  ['src/cacheWatch.ts', 'sessionName', 1],
  // A SessionRecord's `name` — the Records' tables (markup, no t()) and SESSION_NAME_CARRIERS' s.name.
  ['src/stats.ts', 'sessionName', 1],
  // The preview's entries (statusText.ts previewCache) name their sessions with t('Session {0}', …) — the full form.
]

/**
 * 1.12 R1-F5 (the lead, after P10): the page's tr() calls are scanned like t() — src/webview/main.ts defines its own tr and
 * imports no t. A session's name reaches the page as markup, never as a tr() argument today: the Agents tree's rows carry
 * it in `label`, `fullLabel` and `idName` (agentTreeBuild.ts; the page's agentLabel/agentSpoken build markup from them),
 * the Records' tables in their row cells (recordsTable — markup). These are the expressions by which a name would reach a
 * tr() key — `[expression, where the name comes from]`; `label` alone is not one (a bar's, a budget's, a model's label are
 * tr() arguments today), so the tree item's and the agent payload's are named with their object. The test holds that no
 * tr() call passes one; a tr() key that takes one is a key of SESSION_NAME_KEYS with a carrier of its own (D10 rule 2).
 */
export const SESSION_NAME_PAGE_FIELDS: ReadonlyArray<readonly [string, string]> = [
  ['fullLabel', 'a tree row\'s full name (agentTreeBuild.ts `fullLabel`; the page\'s agentLabel/agentSpoken read it)'],
  ['idName', 'a tree row\'s id name (agentTreeBuild.ts `idName`)'],
  ['it.label', 'a tree item\'s label — `it` in the page\'s tree renderers (agentLabel({ label: it.label, fullLabel: it.fullLabel, … }))'],
  ['n.label', 'an agent payload\'s label — `n` in agentLabel(n, kind) and agentSpoken(n, …)'],
]

/**
 * 1.13 B5 rule 1 (P1): the t() keys with a placeholder that receives a reset clock — `[key, placeholder]`: a value of
 * `resetClock(…)` (src/time.ts) or of `formatReset(…)`'s `absolute` and `both` forms, which write the weekday in front of
 * the clock once the reset is a day or more away — "14:20" today, "Thu 14:20" beyond. The slot holds either, so a
 * translation writes a form that reads with both: a label ("Reset: {0}"), a colon or brackets, never a preposition that
 * takes a clock hour only (German *um*, Danish *kl.*, Ukrainian *о*, Greek *στις* — 1.12's Review L). No pattern judges a
 * preposition (§7a Q27: a list, no rule): the brief names every key ("1.13: your pending list"), and a test finds them by
 * a scan of every t() call of src/ and every tr() call of the page, which follows the two functions' values through
 * variables, local functions, object fields, conditionals and wrapper calls into the arguments. A key that takes
 * `formatTime` without a weekday — a clock of today — is not one ("{0} finished a turn at {1}").
 */
export const RESET_CLOCK_KEYS: ReadonlyArray<readonly [string, string]> = [
  // statusText.ts resetSuffix — the bar's reset part: `absolute` (formatReset's text) and `both` (resetClock).
  ['resets at {0}', '{0}'],
  ['resets at {0} (in {1})', '{0}'],
  // time.ts formatReset — the `both` form's two whole messages around resetClock's clock (1.11 D12).
  ['{0} (in {1})', '{0}'],
  ['{0} (reset due)', '{0}'],
  // textViews.ts, the usage Quick Pick's detail — the view model's `resetAbsolute` (formatReset, absolute).
  ['reset at {0}', '{0}'],
  // notify.ts sentenceOf — the notifications' reset words (1.12 host n=68, n=70, n=73): `reset(…)` is resetClock, the ETA
  // `estimate(reset(…))` is one too, with its ~.
  ['{0}, {1} window: {2} used — resets at {3}.', '{3}'],
  ['{0}, {1} window: exhausted — resets at {2}.', '{2}'],
  ['{0}, {1} window: {2} used, runs out at {3} — before it resets at {4}.', '{3}'],
  ['{0}, {1} window: {2} used, runs out at {3} — before it resets at {4}.', '{4}'],
  // 1.14 B1 (P2, R1-F7-113): paceExplain.ts explainWindow — the reset a full window waits for, through the explanation
  // input's `resetClock` (viewModel.ts quotaCard: resetClock(ms, now, tcfg)); a seven-day window's is days away.
  ['{0} % used — over the limit until the reset at {1}.', '{1}'],
  ['{0} % used — exhausted until the reset at {1}.', '{1}'],
  // 1.15 A1 (P2, R-P2-114-measuring): paceExplain.ts measuringLine — the measuring phase's end, through the explanation
  // input's `resetClock`; up to 20 % of a seven-day window is 33.6 h, so the end may lie on another day ("Tu 14:00").
  ['Measuring until {0} % of the window has passed ({1}); no verdict before that unless usage exceeds {2} %.', '{1}'],
  ['Measuring until {0} % of the window has passed ({1}); no verdict before that.', '{1}'],
]

/** 1.14 B1 (P2): the keys RESET_CLOCK_KEYS gained in 1.14 — the brief names them in "1.14: your pending list", not in 1.13's. */
export const RESET_CLOCK_KEYS_1_14: ReadonlyArray<string> = [
  '{0} % used — over the limit until the reset at {1}.',
  '{0} % used — exhausted until the reset at {1}.',
]

/**
 * 1.15 A1 (P2): the keys RESET_CLOCK_KEYS gained in 1.15 — the measuring line's two keys with the clock; the brief names
 * them in "1.15: your pending list", item 2, and the ledger lists them `review` (n=7, n=8).
 */
export const RESET_CLOCK_KEYS_1_15: ReadonlyArray<string> = [
  'Measuring until {0} % of the window has passed ({1}); no verdict before that unless usage exceeds {2} %.',
  'Measuring until {0} % of the window has passed ({1}); no verdict before that.',
]

/**
 * 1.15 A7 (P1, R-RLC-114-reset-forms, §7a Q1): the six languages that wrote a clock-only preposition before a reset clock
 * in 1.14 ("réinit. à {0}", "renova às {0}", "reset alle {0}", "reset o {0}", "reset om {0}", "đặt lại lúc {0}") and take
 * the label or the bracket form in every RESET_CLOCK_KEYS slot from 1.15 on — the German's and 1.14's n=10/11 form. The
 * ledger's n=1–6 list the six keys `review` for every language (the ledger has no per-language entry); the brief's "1.15:
 * your pending list" names the six languages' task. The test that holds their values — no clock-only preposition right
 * before a slot, a list per language as germanClockProblems has one for German — is the join's (P6 (a)), never a rule
 * over the other twenty-one.
 */
export const RESET_FORM_LANGUAGES_1_15: ReadonlyArray<string> = ['fr', 'pt-br', 'it', 'pl', 'nl', 'vi']

/**
 * 1.15 A7 rule 4 (P6 (a), the join): the clock-only prepositions each of RESET_FORM_LANGUAGES_1_15 wrote before a reset
 * clock in 1.14 — none of them may stand right before a RESET_CLOCK_KEYS slot from 1.15 on (resetFormProblems), as
 * germanClockProblems holds „um" for German. A list per language, never a pattern over the other twenty-one (§0b.14: no
 * pattern judges a preposition).
 */
export const RESET_FORM_PREPOSITIONS_1_15: Readonly<Record<string, ReadonlyArray<string>>> = {
  fr: ['à '], 'pt-br': ['às ', 'as '], it: ['alle ', 'alla '], pl: ['o '], nl: ['om '], vi: ['lúc '],
}

/**
 * 1.13 B5 rule 1: what the scan finds that is no reset clock — `[key, placeholder, reason]`, each read at its call site
 * (§0b.14: an exception is per key and with its reason). The scan follows values, not the branch that picks a message.
 */
export const RESET_CLOCK_EXCEPTED: ReadonlyArray<readonly [string, string, string]> = [
  ['resets {0}', '{0}', 'statusText.ts resetSuffix passes formatReset\'s text to it only for tokenPace.resetFormat `relative` — the countdown `2h14m` (relativeShort); `absolute` takes "resets at {0}", `both` returns before, `none` writes nothing'],
]

/**
 * 1.13 B5 rule 1: the calls of the two functions in src/ — `[file, callee, count]`, the definitions not counted. Each
 * call's value goes where the scan follows it; a new call is a clock to trace (as SESSION_NAME_SOURCES pins the name
 * functions' calls). formatReset's `relative` form (viewModel.ts's card and Quick Pick countdown) is counted and makes no
 * clock.
 */
export const RESET_CLOCK_SOURCES: ReadonlyArray<readonly [string, string, number]> = [
  // sentenceOf's `reset` — the notifications' clocks.
  ['src/notify.ts', 'resetClock', 1],
  // resetSuffix (the bar's reset part), tooltipReset (the tooltip's table cell), the compact item's body.
  ['src/statusText.ts', 'formatReset', 3],
  // resetSuffix's `both` message.
  ['src/statusText.ts', 'resetClock', 1],
  // formatReset's own clock.
  ['src/time.ts', 'resetClock', 1],
  // The window's `reset` (relative — a countdown) and `resetAbsolute` (absolute — the Quick Pick's "reset at {0}").
  ['src/viewModel.ts', 'formatReset', 2],
  // 1.14 B1 (P2): the explanation input's `resetClock` — the full window's "until the reset at {1}"; 1.15 A1 (P2): the same
  // one call, a second use — the measuring phase's end.
  ['src/viewModel.ts', 'resetClock', 1],
]

/**
 * 1.14 B2 rule 1 (P1): the t() and tr() keys with a placeholder that receives a clock stamp — `[key, placeholder]`: a value
 * of `clockStamp(…)` (src/time.ts), which writes `14:20` for a time of today and `2026-09-26 14:20` for one of another day.
 * The slot holds either, so a translation writes a form that reads with both: a label (`Recorded: {0}`), a colon or
 * brackets, never a preposition that takes a clock hour only (German *um*, Danish *kl.*, Ukrainian *о*, Greek *στις*) — the
 * reset-clock slots' rule (RESET_CLOCK_KEYS), for a slot that may hold a date. The brief names every key ("1.14: clock
 * stamps"); a test finds them by the clock scan (CLOCK_SCAN, 1.13's reset-clock scan made one scan) with the stamp's spec
 * (CLOCK_STAMP_SPEC), which follows the value through variables, local functions, a function's parameters, a function
 * passed as an argument, the view model's two clock fields (CLOCK_STAMP_FIELDS' followed ones), conditionals and wrapper
 * calls into the arguments. A key that takes `formatTime`
 * — a clock of today, never a date — is not one ("{0} finished a turn at {1}", "Sent at {0}").
 */
export const CLOCK_STAMP_KEYS: ReadonlyArray<readonly [string, string]> = [
  // agentTreeBuild.ts rejectedRows — the details' "Last request" row.
  ['rejected at {0}', '{0}'],
  ['rejected at {0} — {1}', '{0}'],
  // outcomeState — an agent's end as the parent recorded it.
  ['Stopped — the parent recorded ‘{0}’ at {1}.', '{1}'],
  ['Failed — the parent recorded the failure at {0}.', '{0}'],
  ['Completed — the parent recorded the result at {0}.', '{0}'],
  // agentState — an agent's state inferred from its transcript after, or without, an outcome.
  ['Running — inferred: the transcript changed {0}, after an outcome was recorded at {1}.', '{1}'],
  ['Unknown — inferred: the transcript went on after an outcome was recorded at {0}, and has been silent since {1}.', '{0}'],
  ['Unknown — inferred: the transcript went on after an outcome was recorded at {0}, and has been silent since {1}.', '{1}'],
  ['Unknown — inferred: no result was recorded; the last request, at {0}, was rejected.', '{0}'],
  ['Unknown — inferred: no result was recorded; the last request, at {0}, was rejected — {1}.', '{0}'],
  ['Unknown — inferred: no result was recorded and the transcript has been silent since {0}, after a {1} call; the agent may have been stopped.', '{0}'],
  ['Unknown — inferred: no result was recorded and the transcript has been silent since {0}; the agent may have been stopped.', '{0}'],
  // pendingState — an agent the parent launched and whose transcript was never seen.
  ['Unknown — inferred: the parent recorded the launch at {0} but no result, and the agent\'s transcript was never seen; the agent may have been stopped.', '{0}'],
  // sessionState — a session's own transcript silent.
  ['Idle — inferred: the session transcript has been silent since {0}.', '{0}'],
  // runOutcomeState and runState — a workflow run's recorded and inferred states.
  ['Stopped — the parent recorded ‘{0}’ for this run at {1}.', '{1}'],
  ['Failed — the parent recorded the failure of this run at {0}.', '{0}'],
  ['Completed — the parent recorded the end of this run at {0}.', '{0}'],
  ['Unknown — inferred: the parent launched this run at {0}, but no agent of it was ever seen.', '{0}'],
  ['Running — inferred: an agent of this run wrote on after the parent recorded its end at {0}.', '{0}'],
  // recordRow — the run record's row, Claude Code's own figures, its start through `or(…, (x) => stamp(…))`.
  ['{0} · started {1} · {2} agents · {3} tokens · {4} tool calls · {5} · default model {6}', '{1}'],
  // hookSentence — the agent hook's wait, the stamp through the function's parameter.
  ['The agent hook reported at {0}: waiting for approval.', '{0}'],
  ['The agent hook reported at {0}: waiting for input.', '{0}'],
  // hookRows and recordedRows — "waiting for approval at 14:20", "done at 14:20".
  ['{0} at {1}', '{1}'],
  // compactionRows — the last compaction.
  ['{0} · last at {1} (manual, {2} → {3})', '{1}'],
  ['{0} · last at {1} (auto, {2} → {3})', '{1}'],
  ['{0} · last at {1} (–, {2} → {3})', '{1}'],
  // cacheWatch.ts cacheLineText, cacheCostText and codexCacheText — the prompt cache's line, the cold start, the Codex line.
  ['{0} · prompt cache cold since {1} (1 h TTL)', '{1}'],
  ['{0} · prompt cache cold since ~{1} (1 h TTL, estimated from the transcript)', '{1}'],
  ['A cold start after {0} re-writes {1} tokens instead of reading them from the cache.', '{0}'],
  ['A cold start after {0} re-writes {1} tokens at the 1 h write rate ({2}× input, {3}) instead of reading them from the cache ({4}× input, {5}).', '{0}'],
  ['A cold start after {0} re-writes {1} tokens at the 1 h write rate ({2}× input) instead of reading them from the cache ({3}× input).', '{0}'],
  ['Codex prompt cache · last request at {0} · OpenAI keeps a cached prompt prefix at least 30 minutes after its last use for GPT-5.6 and later — ~until {1}, perhaps longer.', '{0}'],
  ['Codex prompt cache · last request at {0} · OpenAI keeps a cached prompt prefix at least 30 minutes after its last use for GPT-5.6 and later — ~until {1}, perhaps longer.', '{1}'],
  // time.ts lastFailureText — the failed quota attempt.
  ['Last attempt at {0} failed: {1}', '{0}'],
  // The page (src/webview/main.ts) — the view model's startClock and lastClock, the words a screen reader gets.
  ['silent since {0}', '{0}'],
  ['since {0}', '{0}'],
  // 1.14 B1 rule 2 (P2, §7a Q8): paceExplain.ts explainWindow — a stated reset that has passed, through the explanation
  // input's `stamp` (viewModel.ts quotaCard: clockStamp(ms, now, tcfg)); a reading days old names the reset's day.
  ['The stated reset ({0}) has passed and no reading since has caught up: the {1} % belongs to the window before it, so the bar stays neutral until a newer reading arrives.', '{0}'],
  // 1.14 A4 rule 10 (P5): textViews.ts, the Quick Pick's project row — its last activity (ProjectRow.lastActive, stats.ts
  // projectRows: clockStamp of the project's newest counted line).
  ['Last activity: {0}', '{0}'],
  // 1.15 A2 (P2, R-R1-114-cache-expiry): promptCache.ts promptCacheText — the expiry of the last reading, through its
  // parameter `stamp` (statusText.ts and viewModel.ts pass clockStamp(ms, now, tcfg)); a reading of an earlier day names it.
  ['prompt cache · expired at {0} (last reading)', '{0}'],
  ['prompt cache · expired at {0} (last reading) · hit ratio {1}', '{0}'],
  // 1.15 A2 (P2): stats.ts localBlock — the local estimate's first counted hour, five hours back and so past midnight.
  ['Local estimate — {0} tokens in the last {1} h, first counted at {2}. Not the provider’s window; no limit is known.', '{2}'],
]

/**
 * 1.15 A2 (P2): the keys CLOCK_STAMP_KEYS gained in 1.15 — the brief names them in "1.15: your pending list", item 2, and
 * in "1.14: clock stamps", and the ledger lists them `review` (n=9–11).
 */
export const CLOCK_STAMP_KEYS_1_15: ReadonlyArray<string> = [
  'prompt cache · expired at {0} (last reading)',
  'prompt cache · expired at {0} (last reading) · hit ratio {1}',
  'Local estimate — {0} tokens in the last {1} h, first counted at {2}. Not the provider’s window; no limit is known.',
]

/**
 * 1.14 B2 rule 1: what the scan finds that is no clock-stamp slot — `[key, placeholder, reason]`, each read at its call
 * site (an exception is per key and with its reason). None at 1.14 P1: every slot the scan finds is one.
 */
export const CLOCK_STAMP_EXCEPTED: ReadonlyArray<readonly [string, string, string]> = []

/**
 * 1.14 B2 rule 1: the calls of `clockStamp` in src/ and of agentTreeBuild.ts's wrapper `stamp` — `[file, callee, count]`,
 * the definitions not counted. Each call's value goes where the scan follows it; a new call is a stamp to trace.
 */
export const CLOCK_STAMP_SOURCES: ReadonlyArray<readonly [string, string, number]> = [
  // `stamp(ms, now, tcfg)`, the tree's one door to the form.
  ['src/agentTreeBuild.ts', 'clockStamp', 1],
  // The tree's stamps: the states' sentences, the details' rows (a row's value), the run record, the hook, `clockOf`.
  ['src/agentTreeBuild.ts', 'stamp', 21],
  // The prompt cache's cold line (1), the cold start's time (2), the Codex line's two times (2).
  ['src/cacheWatch.ts', 'clockStamp', 5],
  // Two English log lines of the keep-warm host (the Output channel's data, never translated) — no t() slot.
  ['src/keepWarmHost.ts', 'clockStamp', 2],
  // The records' sessions: a session's start, a table cell shown as it is (CLOCK_STAMP_FIELDS `start`); 1.14 P5: a project's
  // last activity (CLOCK_STAMP_FIELDS `lastActive`); 1.15 A2 (P2): the local estimate's first counted hour.
  ['src/stats.ts', 'clockStamp', 3],
  // The failed quota attempt's sentence.
  ['src/time.ts', 'clockStamp', 1],
  // 1.14 B1 rule 2 (P2): the explanation input's `stamp` — the passed reset's "The stated reset ({0}) has passed …"; 1.15
  // A2 (P2): promptCacheCard's stamp for promptCacheText, the card's expiry.
  ['src/viewModel.ts', 'clockStamp', 2],
  // 1.15 A2 (P2): the tooltip's prompt-cache line — its stamp for promptCacheText.
  ['src/statusText.ts', 'clockStamp', 1],
  // 1.15 A2 (P2): promptCacheText's call of its parameter `stamp` — the expiry of an ended cache (the callee's name is the
  // tree wrapper's, so the scan counts it; its value is the callers' clockStamp).
  ['src/promptCache.ts', 'stamp', 1],
]

/**
 * 1.14 B2 rule 1: the object fields a clock stamp is written into — `[field, followed, reason]`. The scan follows a field
 * the list names followed into every `.field` it meets (as the reset-clock scan follows `resetAbsolute`); a field whose
 * name is common to many objects (`value`, `start`) would take every such access for a stamp, so it is followed by hand
 * and named here with where its value goes. The scan finds every field a stamp is written into; the test asks for
 * exactly these.
 */
export const CLOCK_STAMP_FIELDS: ReadonlyArray<readonly [string, boolean, string]> = [
  ['firstAt', false, 'stats.ts localBlock (1.15 A2) — LocalBlockRow.firstAt, the local estimate\'s first counted hour, held beside the row\'s text that already says it ("first counted at {2}") and read by no view; a common name (PendingMessage.firstAt in agg.ts, the keep-warm siblings\' firstAt) of times in milliseconds, never a stamp'],
  ['lastActive', true, 'stats.ts projectRows (1.14 P5) — a project\'s last activity, ProjectRow.lastActive: the Quick Pick\'s "Last activity: {0}", the page\'s and the markdown\'s table cell'],
  ['lastClock', true, 'agentTreeBuild.ts clockOf — the view model\'s clock of a node\'s last line; the page words it "silent since {0}"'],
  ['startClock', true, 'agentTreeBuild.ts clockOf — the view model\'s clock of a node\'s start; the page words it "since {0}"'],
  ['stamp', true, 'viewModel.ts quotaCard — the explanation input\'s formatter (ExplainInput.stamp, a function field — 1.14 P2), called by paceExplain.ts for the passed reset "The stated reset ({0}) has passed …"'],
  ['start', false, 'stats.ts, the records\' longest and largest sessions — a table cell (the page\'s recordFigure, the markdown table) and the Quick Pick\'s description joined with " · " (textViews.ts rest), never a t() placeholder'],
  ['value', false, 'agentTreeBuild.ts, a details row\'s value (Started, Since first line, Last activity) — printed beside its label (the page\'s details panel, the markdown table\'s cell), never a t() placeholder'],
]

/**
 * 1.14 A4 rule 9 (P5): the t() keys with a placeholder that receives a project's label — `[key, placeholder]`: a value of
 * `projectLabel(…)` (src/project.ts), which is a folder's name as written (Latin letters, digits and `_ . : @ -`, at most 64
 * characters), the pseudonym `p:8f31c0a4e2b1`, `(no project)` or `other projects`. The slot holds any of them, so a
 * translation writes a form that reads with each — a label, a colon, brackets — and never inflects or translates it. The
 * brief names every key ("1.14: your pending list", the project words); a test finds them by the clock scan (CLOCK_SCAN)
 * with the label's spec (PROJECT_LABEL_SPEC) — the value followed through variables, functions, parameters and function
 * arguments into a t() or tr() argument — and by the fields it is written into, which the scan does not follow
 * (PROJECT_LABEL_FIELDS: `project`, `label` and `detail` are fields of many objects — a bucket's key is its `project`),
 * each key reached so named in PROJECT_LABEL_BY_FIELD with its field and the call that reads it. The page draws a label as
 * markup (the table's cells, the chips, a session root's `sub`), never as a tr() argument at 1.14 P5.
 */
export const PROJECT_LABEL_KEYS: ReadonlyArray<readonly [string, string]> = [
  // textViews.ts quickPickItems — the Quick Pick's project row, a ProjectRow's `project` (PROJECT_LABEL_BY_FIELD).
  ['Project {0}: {1}', '{0}'],
  // textViews.ts recordLines — the Records' top projects, a RecordEntry's `label` (PROJECT_LABEL_BY_FIELD).
  ['Top project {0}: {1}', '{0}'],
  // viewModel.ts buildViewModel — the project filter's line: the chosen projects' labels joined by listOf (found by the scan).
  ['project filter: {0}', '{0}'],
]

/**
 * 1.14 A4 rule 9: the keys a label reaches through a field the scan does not follow — `[key, placeholder, field, the call's
 * text in the file, file]`; the test holds that the call stands in its file as written and that the field is one of
 * PROJECT_LABEL_FIELDS.
 */
export const PROJECT_LABEL_BY_FIELD: ReadonlyArray<readonly [string, string, string, string, string]> = [
  ['Project {0}: {1}', '{0}', 'project', "t('Project {0}: {1}', p.project, p.usage)", 'src/textViews.ts'],
  // 1.15 P4 (pinned and changed: the call's text — §3 A3 rule 2 names the unattributed key and the folded projects by keys
  // of their own, `table`'s label now takes the row's projectKey; the key and its slot unchanged).
  ['Top project {0}: {1}', '{0}', 'label', ": t('Top project {0}: {1}', row, usage)), r.topProjects)", 'src/textViews.ts'],
]

/**
 * 1.14 A4 rule 9: the object fields a project's label is written into — `[field, followed, reason]`. None is followed: each
 * is a field of many objects (the scan would take every `.project` of a bucket — a key — for a label), so each is named
 * with where its value goes. The scan finds every field a label is written into; the test asks for exactly these.
 */
export const PROJECT_LABEL_FIELDS: ReadonlyArray<readonly [string, boolean, string]> = [
  ['detail', false, 'stats.ts records — a top session\'s RecordEntry.detail, its project: the Quick Pick\'s item detail, the page\'s and the markdown\'s cell — never a t() placeholder'],
  ['label', false, 'stats.ts records — a top project\'s RecordEntry.label ("Top project {0}: {1}", PROJECT_LABEL_BY_FIELD) —, and viewModel.ts projectChips — a filter chip\'s text, markup on the page'],
  ['project', false, 'stats.ts projectRows and sessionRows — ProjectRow.project ("Project {0}: {1}", PROJECT_LABEL_BY_FIELD), SessionRow.project (the Quick Pick\'s description joined with " · "), the page\'s and the markdown\'s cells'],
]

/**
 * 1.14 A4 rule 9: the calls of `projectLabel` in src/ — `[file, callee, count]`, the definition not counted. Each call's value
 * goes where the scan follows it or PROJECT_LABEL_FIELDS names; a new call is a label to trace.
 */
export const PROJECT_LABEL_SOURCES: ReadonlyArray<readonly [string, string, number]> = [
  // buildForest — a session root's project, the root's `sub` (markup: the page's row, the running list's context line).
  ['src/agentTreeBuild.ts', 'projectLabel', 1],
  // Aggregator.projectLabelOf — the label as the table holds it (1.14 P7: the tests' reader; the exports name a project
  // through their own call below).
  ['src/agg.ts', 'projectLabel', 1],
  // 1.14 P7 (pinned and changed: + exporter.ts): projectNamer — the CSV's column, buckets[].project and sessions[].project
  // (§0a.7); data of the English files, never a t() slot.
  ['src/exporter.ts', 'projectLabel', 1],
  // records (the top sessions' detail, the top projects' label), projectRows, sessionRows.
  ['src/stats.ts', 'projectLabel', 4],
  // buildViewModel's project filter line, projectChips' chips.
  ['src/viewModel.ts', 'projectLabel', 2],
]

// ---------------------------------------------------------------------------
// What a language is measured against: the English source and the German reference
// ---------------------------------------------------------------------------

const PARTS = ['dashboard', 'host', 'model', 'text'] as const
type Part = typeof PARTS[number]

interface Source {
  /** Every t() key of src/, as scripts/l10n-extract.mjs reads them. */
  keys: string[]
  /** package.nls.json. */
  english: Record<string, string>
  /** The key set of each German part: the shape every language's parts mirror (§3 B1). */
  germanParts: Record<Part, string[]>
  /** The keys of webviewWords(): the page's own words, concatenated into markup. */
  pageWords: string[]
  /** languageName() of every id with no bundle installed: the registry's names in English. */
  names: Array<{ id: string; english: string }>
  /** weekdayWords() with no bundle installed: 'Sun' … 'Sat'. */
  weekdays: string[]
}

const readTable = (file: string): Record<string, string> => JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>

/** The seam is module state; every test that installs a bundle puts it back. */
function pristine(): void {
  setBundle(undefined)
  setLocale(undefined)
  setLang(undefined)
  setDir(undefined)
}

/** dashboard.ts imports `vscode`; the module is required behind the stub dashboard.test.ts uses. */
function pageWordKeys(): string[] {
  const mod = require('node:module')
  if (!mod._load.stubbed) {
    const original = mod._load
    const load = function (this: unknown, request: string, parent: unknown, isMain: boolean): unknown {
      if (request === 'vscode') return { commands: { executeCommand: () => undefined } }
      return original.call(this, request, parent, isMain)
    }
    load.stubbed = true
    mod._load = load
  }
  const { pageWords } = require('../src/dashboard') as typeof import('../src/dashboard')
  pristine()
  return Object.keys(pageWords().dict)
}

let source: Source | null = null
function src(): Source {
  if (source) return source
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'l10n-extract.mjs'), '--json'], { cwd: ROOT, encoding: 'utf8' })
  assert.equal(r.status, 0, `l10n-extract failed:\n${r.stderr}`)
  const keys = Object.keys((JSON.parse(r.stdout) as { keys: Record<string, string[]> }).keys)
  const germanParts = {} as Record<Part, string[]>
  for (const part of PARTS) germanParts[part] = Object.keys(readTable(join(ROOT, 'l10n', 'parts', `${part}.de.json`)))
  pristine()
  source = {
    keys,
    english: readTable(join(ROOT, 'package.nls.json')),
    germanParts,
    pageWords: pageWordKeys(),
    names: LANGUAGES.map((e) => ({ id: e.id, english: languageName(e.id) })),
    weekdays: weekdayWords(),
  }
  return source
}

// ---------------------------------------------------------------------------
// The files of one language
// ---------------------------------------------------------------------------

interface LangFiles {
  id: string
  root: string
  bundle: Record<string, string> | null
  parts: Partial<Record<string, Record<string, string>>>
  nls: Record<string, string> | null
  /** Files that exist but do not parse as a JSON object. */
  unreadable: string[]
  /** 1.10 B1: l10n/pending/<id>.json as read, or null when the language has none (nothing left to do). */
  pending: Pending | null
  /** The number of entries of l10n/rekey.json beside it, or null where there is no ledger. */
  ledger: number | null
  /** PENDING_ALLOWED, or what a test asks for: whether the rules read the pending list at all. */
  pendingAllowed: boolean
}

/** 1.10 B1: a bundle key on a language's pending list — the parts it is listed for, and what is left to do there. */
interface PendingKey { parts: string[]; state: 'translate' | 'review'; why: string }
/** 1.10 B1: l10n/pending/<id>.json, as scripts/l10n-rekey.mjs writes it. */
interface Pending {
  v: number
  /** How many entries of l10n/rekey.json are applied to the language's files. */
  applied: number
  bundle: Record<string, PendingKey>
  nls: Record<string, { state: 'translate' | 'review'; why: string }>
}

const own = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k)
const isTable = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const PENDING_FILE = (id: string): string => `l10n/pending/${id}.json`

/** The pending entry of a bundle key — only while the rules read the list, and only a well-formed one. */
function pendingKey(l: LangFiles, key: string): PendingKey | null {
  if (!l.pendingAllowed || !l.pending || !isTable(l.pending.bundle) || !own(l.pending.bundle, key)) return null
  const e = l.pending.bundle[key]
  return isTable(e) && Array.isArray(e.parts) ? e : null
}
/** A key the language has not translated yet: listed `translate` — for `part`, when one is named. */
const translatePending = (l: LangFiles, key: string, part?: string): boolean => {
  const e = pendingKey(l, key)
  return e !== null && e.state === 'translate' && (part === undefined || e.parts.includes(part))
}
/** A manifest key the language has not translated or reviewed yet. */
const nlsPending = (l: LangFiles, key: string): boolean =>
  l.pendingAllowed && l.pending !== null && isTable(l.pending.nls) && own(l.pending.nls, key)

/** `host.pt-br.json` → part and id — the rule scripts/merge-l10n.mjs names a part by. */
const PART_FILE = /^([A-Za-z0-9_-]+)\.([a-z]{2,3}(?:-[A-Za-z0-9]+)*)\.json$/

function readObject(file: string, unreadable: string[], label: string): Record<string, string> | null {
  if (!existsSync(file)) return null
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as unknown
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) return v as Record<string, string>
  } catch { /* named below */ }
  unreadable.push(label)
  return null
}

function loadLang(root: string, id: string, pendingAllowed: boolean = PENDING_ALLOWED): LangFiles {
  const unreadable: string[] = []
  const parts: Partial<Record<string, Record<string, string>>> = {}
  const partsDir = join(root, 'l10n', 'parts')
  for (const f of existsSync(partsDir) ? readdirSync(partsDir).sort() : []) {
    const m = PART_FILE.exec(f)
    if (!m || m[2] !== id) continue
    const table = readObject(join(partsDir, f), unreadable, `l10n/parts/${f}`)
    if (table) parts[m[1]] = table
  }
  const pending = readObject(join(root, PENDING_FILE(id)), unreadable, PENDING_FILE(id)) as unknown as Pending | null
  let ledger: number | null = null
  const ledgerFile = join(root, 'l10n', 'rekey.json')
  if (existsSync(ledgerFile)) {
    try {
      const entries = (JSON.parse(readFileSync(ledgerFile, 'utf8')) as { entries?: unknown }).entries
      if (Array.isArray(entries)) ledger = entries.length
    } catch { /* --check and the ledger's test name it */ }
  }
  return {
    id,
    root,
    bundle: readObject(join(root, 'l10n', `bundle.l10n.${id}.json`), unreadable, `l10n/bundle.l10n.${id}.json`),
    parts,
    nls: readObject(join(root, `package.nls.${id}.json`), unreadable, `package.nls.${id}.json`),
    unreadable,
    pending,
    ledger,
    pendingAllowed,
  }
}

/** Every language with a file on disk — a bundle, a part, a manifest translation or a record — in the registry's order. */
function languagesOnDisk(root: string = ROOT): string[] {
  const ids = new Set<string>()
  const add = (dir: string, re: RegExp, group = 1): void => {
    if (!existsSync(dir)) return
    for (const f of readdirSync(dir)) { const m = re.exec(f); if (m) ids.add(m[group]) }
  }
  add(join(root, 'l10n'), /^bundle\.l10n\.(.+)\.json$/)
  add(root, /^package\.nls\.(.+)\.json$/)
  add(join(root, 'l10n', 'parts'), PART_FILE, 2)
  add(join(root, 'l10n', 'nls-sources'), /^(.+)\.json$/)
  add(join(root, 'l10n', 'pending'), /^(.+)\.json$/)
  const order = (id: string): number => { const i = (LANGUAGE_IDS as readonly string[]).indexOf(id); return i < 0 ? 999 : i }
  return [...ids].sort((a, b) => order(a) - order(b) || (a < b ? -1 : 1))
}

// ---------------------------------------------------------------------------
// Small tools
// ---------------------------------------------------------------------------

const J = (x: unknown): string => JSON.stringify(x)
const count = (s: string, needle: string): number => s.split(needle).length - 1
const sorted = (xs: string[]): string[] => [...xs].sort()
/** The entries of a bundle a rule reads: every key the bundle translates. */
const entries = (t: Record<string, string> | null): Array<[string, string]> =>
  t ? Object.entries(t).filter((e): e is [string, string] => typeof e[1] === 'string') : []
/**
 * The manifest's entries beside the English: [key, English, translation]. 1.10 B1: a key on the language's pending list
 * is left out — its value is the English (added) or a translation of the English before the change (reworded), so the
 * rules that compare a value with today's English (T3, T4, T5, T7, T9) have nothing to say about it until it is done.
 */
function nlsEntries(s: Source, l: LangFiles): Array<[string, string, string]> {
  if (!l.nls) return []
  return Object.entries(s.english).filter(([k]) => typeof l.nls![k] === 'string' && !nlsPending(l, k)).map(([k, en]) => [k, en, l.nls![k]])
}

const placeholders = (s: string): string[] => sorted([...s.matchAll(/\{(\d+)\}/g)].map((m) => m[0]))
const MARKS = ['~', '⚠', '≈', '–', '%', '×', '→', '·'] as const
const NLS_MARKS = ['~', '⚠', '≈', '–'] as const
const withoutFences = (s: string): string => s.replace(/```[\s\S]*?```/g, ' ')
const spans = (s: string): string[] => sorted([...withoutFences(s).matchAll(/`([^`\n]+)`/g)].map((m) => m[1]))
const ids = (s: string): string[] => sorted([...s.matchAll(/tokenPace\.[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*/g)].map((m) => m[0]))
const codicons = (s: string): string[] => sorted([...s.matchAll(/\$\([a-z0-9-]+(?:~[a-z]+)?\)/g)].map((m) => m[0]))
const commandTargets = (s: string): string[] => sorted([...s.matchAll(/command:([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*)/g)].map((m) => m[1]))
const settingLinks = (s: string): string[] => sorted([...s.matchAll(/#(tokenPace\.[\w.]+)#/g)].map((m) => m[1]))
const commandLinks = (s: string): string[] => sorted([...s.matchAll(/\(command:([\w.]+)\)/g)].map((m) => m[1]))
const jsonBlocks = (s: string): string[] => [...s.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1])
const paragraphs = (s: string): number => s.split('\n\n').length

// 1.12 D4's namePattern (a name's spaces as any run of whitespace), reEsc and LATIN_LETTERS are test/helpers/nls.ts's since
// 1.13 P1, beside the pattern below — the pseudo-RTL bundle is made with them.

/**
 * What stands in a text as code or as a name, never as a word of its language: fences, backtick
 * spans, placeholders, addresses, command targets, setting ids and links, codicons, paths, file
 * names, model ids, the fixed forms that start with a digit (`2h14m`, `12.5K`, a hash) and the words
 * of SAME_IN_EVERY_LANGUAGE — a name of several words also across a line break (1.12 D4). T9 takes these out before it
 * compares; the pseudo-translation keeps them as they are. 1.13 P1: the pattern is protectedPattern (test/helpers/nls.ts),
 * made from this list — the pseudo-RTL bundle is made with the same one (a test holds the names that helper reads from
 * this file equal to SAME_IN_EVERY_LANGUAGE).
 */
const PROTECTED = protectedPattern(SAME_IN_EVERY_LANGUAGE.map(([w]) => w))

/** The words of a text once its code and names are out: runs of letters, two or more. */
function wordsOf(s: string): string[] {
  return (s.replace(PROTECTED, ' ').match(/[\p{L}\p{M}]+/gu) ?? []).filter((w) => [...w].length >= 2)
}
/** A Latin word: letters of LATIN_LETTERS (test/helpers/nls.ts) only. */
const LATIN_WORD = new RegExp(`^[${LATIN_LETTERS}]+$`, 'u')

/** T9, Latin script: the key never its own translation (three words or more), and no four words of it in a row. */
function latinLeft(key: string, value: string): string | null {
  const k = wordsOf(key).map((w) => w.toLowerCase())
  if (k.length >= 3 && value === key) return 'is its own key'
  const v = ` ${wordsOf(value).map((w) => w.toLowerCase()).join(' ')} `
  for (let i = 0; i + 4 <= k.length; i++) {
    const run = k.slice(i, i + 4).join(' ')
    if (v.includes(` ${run} `)) return `keeps four English words in a row: "${run}"`
  }
  return null
}

/**
 * T9, another script: no run of three Latin words of two letters or more. A one-letter token neither counts nor breaks a run.
 * 1.10 B1 (forLead 3, §7a Q19): a × or ÷ between two Latin words ends the run — `scope × period × unit` names three code
 * words of a JSON example the way the English does, `scope period unit` is English left; no other mark breaks a run.
 */
function nonLatinLeft(value: string): string | null {
  const tokens = value.replace(PROTECTED, ' ').match(/[\p{L}\p{M}]+|[×÷]/gu) ?? []
  let run: string[] = []
  for (const tok of tokens) {
    if (tok === '×' || tok === '÷') {
      run = []
    } else if (LATIN_WORD.test(tok)) {
      if ([...tok].length < 2) continue
      run.push(tok)
      if (run.length >= 3) return `keeps three Latin words in a row: "${run.join(' ')}"`
    } else {
      run = []
    }
  }
  return null
}

/** T9: the whole-word pattern of each listed key's ids (1.13 P6: a function of the list, so the guard runs it on a synthetic one). */
function fieldIdPatterns(list: ReadonlyArray<readonly [string, ReadonlyArray<string>, string]>): ReadonlyMap<string, RegExp> {
  return new Map(list.map(([k, ids]) => [k, new RegExp(`(?<![\\p{L}\\p{N}])(?:${ids.map(reEsc).join('|')})(?![\\p{L}\\p{N}])`, 'gu')]))
}
const FIELD_IDS: ReadonlyMap<string, RegExp> = fieldIdPatterns(FIELD_IDS_OF_A_KEY)
/** T9: a key of FIELD_IDS_OF_A_KEY, and its value, with the listed ids taken out — whole words, whatever stands around them. */
function withoutFieldIds(key: string, value: string, patterns: ReadonlyMap<string, RegExp> = FIELD_IDS): [string, string] {
  const re = patterns.get(key)
  return re ? [key.replace(re, ' '), value.replace(re, ' ')] : [key, value]
}

/**
 * The quotation marks a {n} may stand between (T11), and an example between (T15), in any language of the registry.
 * 1.11 A3 rule 3: ” opens too — Swedish and Finnish write ”…” (and »…», which 1.10's sets read already: » was an
 * opening and a closing mark since 1.9, for Danish »…« and the «…» of the others). The examples and the quoted {n} of
 * the files on disk are the same with 1.10's openers and these (a test).
 */
export const OPEN_QUOTES = '“"„«‹「『‘\'‚»›”'
export const CLOSE_QUOTES = '”"“»›」』’\'‘«‹'
/** 1.11 A3 rule 3: the opening marks as 1.10 had them — the test that the files on disk read the same compares with them. */
const OPEN_QUOTES_1_10 = '“"„«‹「『‘\'‚»›'
function quoted(s: string, ph: string, open: string = OPEN_QUOTES, close: string = CLOSE_QUOTES): boolean {
  return new RegExp(`[${reEsc(open)}][\\u00a0\\u202f ]?${reEsc(ph)}[\\u00a0\\u202f ]?[${reEsc(close)}]`).test(s)
}

/**
 * 1.11 A3 rule 2: what T13 counts — grapheme clusters, the characters a reader sees. Hindi's short weekday शुक्र is two
 * of them and five code points; for every language of 1.10 the two counts are equal (a test).
 */
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
export const graphemes = (s: string): number => [...GRAPHEMES.segment(s)].length

/**
 * 1.11 A3 rule 6: the Greek ano teleia. Its canonical decomposition is the middle dot, so NFC — which an editor or a tool
 * may apply to a file — turns U+0387 into U+00B7, the separator T4 counts. T4 therefore counts the marks of the NFC form
 * and names the ano teleia itself: Greek writes a comma or a full stop inside a sentence, never the ano teleia.
 */
export const ANO_TELEIA = '\u0387'

function installed<T>(bundle: Record<string, string> | null, run: () => T): T {
  try {
    setBundle(bundle ?? {})
    return run()
  } finally {
    pristine()
  }
}

const noMemento: MementoLike = { get: <T>(_key: string, fallback: T): T => fallback, update: () => Promise.resolve() }

// ---------------------------------------------------------------------------
// T15 (1.10 B3): the bar's own examples — the documented fixture every example in the settings is built from
// ---------------------------------------------------------------------------

/**
 * The fixture (also in l10n/TRANSLATING.md, T15): Monday 2026-09-28, 03:46 UTC, the time zone UTC. Claude Code's 5 h
 * window is at 25 % with its reset 2 h 14 min away (06:00), its 7 d window at 69 % with exactly 6 days left; 3.1M
 * tokens today, 12.3M in the last 7 days, 48.9M in the last 30 (fresh input, Claude Code only). The settings each
 * example shows: the reset formats and the hour cycles without a bar (`barWidth` 0), the `full` density with a bar of
 * width 8 and no time marker (`timeProgressStyle` none), the `compact` density over both windows (`windowSelect` all);
 * the weekday example is the same reset read two days before it (Saturday 06:00), and the `minimal` example the 5 h
 * window alone (`windowSelect` session) read at 01:30 — a tenth of its clock gone, so 25 % runs ahead of the pace (▲).
 * 1.12 D5: the `budget` example is one budget of the reader's own — Claude Code's tokens today against a daily limit of
 * 4.92M (`tokenPace.budgets`), so the 3.1M of today are 63 %, the figure the bar prints as `63%`.
 */
export const BAR_FIXTURE = {
  now: Date.UTC(2026, 8, 28, 3, 46),
  reset: Date.UTC(2026, 8, 28, 6, 0),
  weekdayAt: Date.UTC(2026, 8, 26, 6, 0),
  paceAt: Date.UTC(2026, 8, 28, 1, 30),
  tokens: { today: 3_100_000, '7d': 12_300_000, '30d': 48_900_000 },
  budget: { scope: 'claude', period: 'day', unit: 'tokens', limit: 4_920_000 },
} as const
const DAY_MS = 86_400_000

/** One way the bar is set up for an example: its settings, and the moment it is read. */
/** `bare`: the example may quote the 5 h window's reset alone (the hour-cycle keys: “06:00 AM”), not a whole item text. */
interface BarVariant { settings: Record<string, unknown>; at?: number; bare?: boolean }
const NO_BAR = { 'tokenPace.barWidth': 0 }
/**
 * The manifest keys whose values quote the bar (1.10 B3): each with the settings its examples show. Every example
 * quoted in a value must be a text the bar builds under one of them (BAR_EXEMPT names none).
 */
export const BAR_EXAMPLE_KEYS: Readonly<Record<string, readonly BarVariant[]>> = {
  'config.resetFormat.enum.relative': [{ settings: { ...NO_BAR, 'tokenPace.resetFormat': 'relative' } }],
  'config.resetFormat.enum.absolute': [
    { settings: { ...NO_BAR, 'tokenPace.resetFormat': 'absolute' } },
    { settings: { ...NO_BAR, 'tokenPace.resetFormat': 'absolute' }, at: BAR_FIXTURE.weekdayAt },
  ],
  'config.resetFormat.enum.both': [{ settings: { ...NO_BAR, 'tokenPace.resetFormat': 'both' } }],
  'config.density.enum.full': [{ settings: { 'tokenPace.density': 'full', 'tokenPace.barWidth': 8, 'tokenPace.timeProgressStyle': 'none' } }],
  'config.density.enum.compact': [{ settings: { 'tokenPace.density': 'compact' } }],
  'config.density.enum.minimal': [{ settings: { 'tokenPace.density': 'minimal', 'tokenPace.windowSelect': 'session' }, at: BAR_FIXTURE.paceAt }],
  'config.summary.period.enum.today': [{ settings: { 'tokenPace.summary.period': 'today' } }],
  'config.summary.period.enum.7d': [{ settings: { 'tokenPace.summary.period': '7d' } }],
  'config.summary.period.enum.30d': [{ settings: { 'tokenPace.summary.period': '30d' } }],
  'config.resetHourCycle.enum.h12': [{ settings: { ...NO_BAR, 'tokenPace.resetFormat': 'absolute', 'tokenPace.resetHourCycle': 'h12' }, bare: true }],
  'config.resetHourCycle.enum.h23': [{ settings: { ...NO_BAR, 'tokenPace.resetFormat': 'absolute', 'tokenPace.resetHourCycle': 'h23' }, bare: true }],
  // 1.12 D5: the budget entry's figure is the bar's notation, as the quota entries' is.
  'config.statusBar.show.enum.budget': [{ settings: { 'tokenPace.statusBar.show': ['budget'], 'tokenPace.budgets': [BAR_FIXTURE.budget] } }],
}
/** An example no fixture can produce, `<id>: <key>: <example>` with its reason — expected: none. */
export const BAR_EXEMPT: ReadonlyArray<readonly [string, string]> = []

/** The Claude Code reading of the fixture, fetched a minute before the moment the bar is read. */
function barQuotas(now: number): QuotaState[] {
  const win = (p: Partial<QuotaWindow>): QuotaWindow => ({
    id: 'session:300', kind: 'session', label: '5 h', shortLabel: '5h', model: null, percent: 25,
    resetsAt: BAR_FIXTURE.reset, windowMinutes: 300, limitReached: false, unlimited: false, ...p,
  })
  return [{
    source: 'claude', ok: true, origin: 'poll', fetchedAt: Math.floor(now / 1000) - 60, planType: 'max20',
    windows: [win({}), win({
      id: 'weekly:10080', kind: 'weekly', label: '7 d', shortLabel: '7d', percent: 69,
      resetsAt: BAR_FIXTURE.now + 6 * DAY_MS, windowMinutes: 10080,
    })],
  }]
}

/** The hour buckets of the fixture: the period's tokens as fresh input, told apart by the days the bar asks for. */
function barUsage(): UsageSource {
  const bucket = (tokens: number): ReturnType<typeof emptyBucket> => {
    const b = emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'd', null, '2026-09-28')
    b.input = tokens
    return b
  }
  return {
    sum: (from: string, to: string, _tcfg: unknown, filter?: { source?: string }) => {
      if (filter?.source !== 'claude') return bucket(0)
      const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS) + 1
      return bucket(days === 1 ? BAR_FIXTURE.tokens.today : days === 7 ? BAR_FIXTURE.tokens['7d'] : days === 30 ? BAR_FIXTURE.tokens['30d'] : 0)
    },
    cost: () => ({ usd: 0, listUsd: 0, unpricedTokens: 0, unpricedModels: [], fastUnpricedTokens: 0, longUnpricedTokens: 0, familyPriced: [], custom: false }),
  } as UsageSource
}

/**
 * 1.12 D5: the budget rows of the variant's `tokenPace.budgets`, as the view model builds them for the bar (`budgetRows`
 * over every provider) — the fixture's tokens of today in one day bucket of 2026-09-28. None without a budget.
 */
function barBudgets(cfg: ReturnType<typeof sanitize>, now: number): ReturnType<typeof budgetRows> {
  const today = emptyBucket('claude', 'claude-opus-4-6', false, 'standard', 'd', null, '2026-09-28')
  today.input = BAR_FIXTURE.tokens.today
  const agg = { ...barUsage(), all: () => [today] } as unknown as StatsCtx['agg']
  const ctx: StatsCtx = { agg, tcfg: readTimeConfig(cfg), pricing: {}, now, sources: ['claude', 'codex'], models: [], showCost: cfg.showCost }
  return budgetRows(ctx, cfg.budgets, now)
}

/**
 * The texts the bar builds for one variant: every item's text, the tail of each from a `· ` on (an example that
 * quotes the reset part alone, “· resets at Mo 06:00”), and the 5 h window's reset as the item prints it (“06:00 AM”).
 */
function barTexts(v: BarVariant): string[] {
  const now = v.at ?? BAR_FIXTURE.now
  const cfg = sanitize({ 'tokenPace.timezone': 'utc', 'tokenPace.resetHourCycle': 'h23', 'tokenPace.windowSelect': 'all',
    'tokenPace.statusBar.show': ['claudeQuota', 'tokens'], ...v.settings })
  const input = { quotas: barQuotas(now), agg: barUsage(), cfg, now, forecasts: new Map(), role: 'single' as const, scanning: false, consent: 'granted' as const,
    budgets: barBudgets(cfg, now) }
  const out: string[] = []
  for (const item of buildItems(input)) {
    out.push(item.text)
    for (let at = item.text.indexOf('· '); at > 0; at = item.text.indexOf('· ', at + 1)) out.push(item.text.slice(at))
  }
  // The bare reset only where the key's example quotes it alone (Review 1a F5): a relative or absolute example must
  // be a whole item text, so “2h14m” or “06:00” alone would not pass for them.
  if (v.bare) out.push(formatReset(BAR_FIXTURE.reset, now, cfg.resetFormat, makeContext(input).tcfg))
  return out
}

/**
 * U+00A0 and U+202F read as a space (1.10 B3): Intl writes them, a manifest may write a plain space. 1.13 P5 (A4 rule 7 —
 * pinned and changed: the bar's text is compared without its bidi controls): in Arabic, Hebrew and Persian the bar
 * carries the code's isolates (src/bidi.ts), a manifest example none (T16 a) — so both sides lose them first.
 */
const barSpaces = (s: string): string => stripBidi(s).replace(/[  ]/g, ' ').trim()
/**
 * The examples a value quotes: the text between two of T11's quotation marks. An apostrophe between two letters
 * (aujourd’hui, dell’ora) is a letter of the word, not a closing mark (1.10 P8's finding): it is masked before the
 * scan and put back in the example.
 */
export function quotedExamples(value: string, open: string = OPEN_QUOTES, close: string = CLOSE_QUOTES): string[] {
  const marks = reEsc(open + close)
  const masked = value.replace(/(?<=\p{L})’(?=\p{L})/gu, '\uE000').replace(/(?<=\p{L})'(?=\p{L})/gu, '\uE001')
  return [...masked.matchAll(new RegExp(`[${reEsc(open)}]([^${marks}]+)[${reEsc(close)}]`, 'g'))]
    .map((m) => barSpaces(m[1].replace(/\uE000/g, '’').replace(/\uE001/g, "'")))
}

/**
 * T15 over one language's manifest: every example of the keys BAR_EXAMPLE_KEYS names equals a text the bar builds
 * for the fixture under the language's bundle and locale, and a value quotes as many examples as the English. `skip`:
 * a key on the language's pending list (the ledger changed its English; the language's package writes it again).
 */
export function barExampleProblems(id: string, file: string, nls: Record<string, string>, bundle: Record<string, string> | null,
  skip: (key: string) => boolean = () => false): string[] {
  const out: string[] = []
  const english = src().english
  // 1.13 P5 (A4 rule 7 — pinned and changed: the bar as it prints in the language — its pinned Intl tag, intlTag, and its
  // direction, so that a right-to-left language's bar carries the isolates barSpaces takes off again).
  const locale = isLanguageId(id) ? intlTag(languageEntry(id).locale, id) : id
  try {
    setBundle(bundle ?? {})
    setLocale(locale)
    setLang(id)
    setDir(isLanguageId(id) ? languageDir(id) : 'ltr')
    for (const [key, variants] of Object.entries(BAR_EXAMPLE_KEYS)) {
      if (skip(key) || typeof nls[key] !== 'string') continue
      const examples = quotedExamples(nls[key])
      const want = quotedExamples(english[key] ?? '').length
      if (examples.length !== want) out.push(`${id}: ${file}: ${key} quotes ${examples.length} example(s), the English ${want}: ${J(nls[key])}`)
      const texts = new Set(variants.flatMap((v) => barTexts(v)).map(barSpaces))
      for (const ex of examples) {
        if (texts.has(ex) || BAR_EXEMPT.some(([at]) => at === `${id}: ${key}: ${ex}`)) continue
        out.push(`${id}: ${file}: ${key} quotes ${J(ex)}, and the bar prints ${J([...texts][0])} (fixture: l10n/TRANSLATING.md, T15)`)
      }
    }
  } finally {
    pristine()
  }
  return out
}

// ---------------------------------------------------------------------------
// The rules — each returns the problems it found, every one naming the language, the file and the key
// ---------------------------------------------------------------------------

type Rule = (s: Source, l: LangFiles) => string[]

/**
 * 1.13 A4 rule 1 (T16): the bidi format characters a translation never writes — ALM U+061C, LRM U+200E, RLM U+200F,
 * LRE … RLO U+202A–U+202E, LRI … PDI U+2066–U+2069 (src/bidi.ts's BIDI_CONTROLS from P5 on; written as escapes, the Trojan
 * Source rule of VS Code 1.62). ZWNJ U+200C and ZWJ U+200D are not among them: Persian writes ZWNJ inside words (سه‌شنبه).
 */
const BIDI_CONTROL_CHARS = new RegExp(BIDI_CONTROLS.source, 'gu')
/** T16 (b): a decimal digit of another script — any \p{Nd} but 0–9 (Arabic-Indic, Extended Arabic-Indic, Devanagari, fullwidth …). */
const FOREIGN_DIGITS = /(?![0-9])\p{Nd}/gu
/** T16 (c): an Arabic presentation form — the shaped letters of U+FB50–U+FDFF and U+FE70–U+FEFF. */
const PRESENTATION_FORMS = /[\uFB50-\uFDFF\uFE70-\uFEFF]/gu
/** T16 (d): a placeholder written otherwise than `{` ASCII digits `}` — typed in visual order (`}0{`), or in other digits (`{٠}`). */
const PLACEHOLDER_LIKE = /\}\p{Nd}+\{|\{[\p{Nd}\s]*\p{Nd}[\p{Nd}\s]*\}/gu
const turnedPlaceholders = (x: string): string[] => (x.match(PLACEHOLDER_LIKE) ?? []).filter((p) => !/^\{[0-9]+\}$/.test(p))
const T16_CLAUSES: ReadonlyArray<readonly [string, (x: string) => string[]]> = [
  ['a bidi control the key lacks (the isolates are the code\'s, never the translation\'s — write in logical order, no direction mark)', (x) => x.match(BIDI_CONTROL_CHARS) ?? []],
  ['a digit of another script the key lacks (the digits 0–9 only: the formatter writes the figures)', (x) => x.match(FOREIGN_DIGITS) ?? []],
  ['an Arabic presentation form (write the letters unshaped, in logical order — a shaped form breaks search, copy and the font\'s own shaping)', (x) => x.match(PRESENTATION_FORMS) ?? []],
  ['a placeholder turned or in other digits (a placeholder is exactly { ASCII digits }, as {0} — never }0{ or {٠})', turnedPlaceholders],
]
/** What `have` holds beyond `want`, as a multiset. */
function beyond(have: readonly string[], want: readonly string[]): string[] {
  const left = [...want]
  return have.filter((x) => { const i = left.indexOf(x); if (i < 0) return true; left.splice(i, 1); return false })
}
/** A character or a short run as its code points: `U+200F`, `}0{ (U+007D U+0030 U+007B)`. */
const shown = (x: string): string => {
  const points = [...x].map((c) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`).join(' ')
  return [...x].length === 1 ? points : `${J(x)} (${points})`
}
/**
 * 1.14 B3 rule 1 (P1): T17's line — at most this many characters, counted as a reader sees them (grapheme clusters, as
 * T13 counts: Hindi's `शुक्र` is two). A key whose every line fits is hard-wrapped, and its value keeps the English's line
 * count with every line within it; a key with a longer line is a paragraph (the Keychain paragraph's lines reach 236),
 * whose value keeps the English's line count only.
 */
export const HARD_WRAP_MAX = 100
const BUNDLE = (l: LangFiles): string => `l10n/bundle.l10n.${l.id}.json`
const NLS = (l: LangFiles): string => `package.nls.${l.id}.json`

const RULES: Record<string, { title: string; rule: Rule }> = {
  T1: {
    title: 'the keys — the bundle\'s are the extracted t() keys, no more, no less; the manifest\'s are package.nls.json\'s, in its order',
    rule: (s, l) => {
      const out = l.unreadable.map((f) => `${l.id}: ${f} is not a JSON object`)
      if (!l.bundle) out.push(`${l.id}: ${BUNDLE(l)} is missing`)
      else {
        const have = new Set(Object.keys(l.bundle))
        const want = new Set(s.keys)
        // 1.10 B1: a key the language has not translated yet is absent while it is listed `translate`; one listed for review is there.
        for (const k of s.keys) if (!have.has(k) && !translatePending(l, k)) out.push(`${l.id}: ${BUNDLE(l)}: no translation of ${J(k)}`)
        for (const k of Object.keys(l.bundle)) if (!want.has(k)) out.push(`${l.id}: ${BUNDLE(l)}: ${J(k)} is no key of src/ (any more)`)
        for (const k of s.keys) {
          if (!have.has(k) && pendingKey(l, k)?.state === 'review') out.push(`${l.id}: ${BUNDLE(l)}: ${J(k)} is listed for review in ${PENDING_FILE(l.id)}, and the bundle has no value for it`)
        }
      }
      if (!l.nls) out.push(`${l.id}: ${NLS(l)} is missing`)
      else {
        const en = Object.keys(s.english)
        const have = Object.keys(l.nls)
        for (const k of en) if (!(k in l.nls)) out.push(`${l.id}: ${NLS(l)}: no translation of ${k}`)
        for (const k of have) if (!(k in s.english)) out.push(`${l.id}: ${NLS(l)}: ${k} is no key of package.nls.json`)
        const common = have.filter((k) => k in s.english)
        const order = en.filter((k) => k in l.nls!)
        const at = common.findIndex((k, i) => k !== order[i])
        if (at >= 0) out.push(`${l.id}: ${NLS(l)}: ${common[at]} stands where package.nls.json has ${order[at]} — the keys are not in its order`)
      }
      return out
    },
  },
  T2: {
    title: 'the parts — the four part files, each with exactly the German part\'s keys',
    rule: (s, l) => {
      const out: string[] = []
      for (const name of Object.keys(l.parts)) {
        if (!(PARTS as readonly string[]).includes(name)) out.push(`${l.id}: l10n/parts/${name}.${l.id}.json is no part the German has`)
      }
      for (const part of PARTS) {
        const table = l.parts[part]
        const file = `l10n/parts/${part}.${l.id}.json`
        if (!table) { out.push(`${l.id}: ${file} is missing`); continue }
        const want = new Set(s.germanParts[part])
        // 1.10 B1: minus the part's keys the language has not translated yet (listed `translate` for this part).
        for (const k of s.germanParts[part]) {
          if (!(k in table) && !translatePending(l, k, part)) out.push(`${l.id}: ${file}: no translation of ${J(k)} (l10n/parts/${part}.de.json has it)`)
        }
        for (const k of Object.keys(table)) if (!want.has(k)) out.push(`${l.id}: ${file}: ${J(k)} is not in l10n/parts/${part}.de.json`)
      }
      return out
    },
  },
  T3: {
    title: 'the placeholders — every value keeps the {n} of its key, each as often',
    rule: (s, l) => [
      ...entries(l.bundle).filter(([k, v]) => J(placeholders(v)) !== J(placeholders(k)))
        .map(([k, v]) => `${l.id}: ${BUNDLE(l)}: ${J(k)} has ${J(placeholders(v))}, its key ${J(placeholders(k))}`),
      ...nlsEntries(s, l).filter(([, en, v]) => J(placeholders(v)) !== J(placeholders(en)))
        .map(([k, en, v]) => `${l.id}: ${NLS(l)}: ${k} has ${J(placeholders(v))}, the English ${J(placeholders(en))}`),
    ],
  },
  T4: {
    title: 'the marks — ~ ⚠ ≈ – % × → · as often as the key (the manifest: ~ ⚠ ≈ –), → and ← as one mark in a language written right to left; ASCII ~, never ～; no Greek ano teleia, which NFC makes a ·',
    rule: (s, l) => {
      const out: string[] = []
      // 1.11 A3 rule 6: the marks of the NFC form — a Greek ano teleia (U+0387) is the separator · there, and counts so.
      const nfc = (x: string): string => x.normalize('NFC')
      const teleia = (file: string, key: string): string => `${l.id}: ${file}: ${key} writes the Greek ano teleia (U+0387), which NFC makes the separator · — write a comma or a full stop`
      // 1.13 A4 rule 3 (§7a Q31): a right-to-left reader reads a range, a sequence or "scroll sideways →" from the right,
      // and the arrow that points on in that reading is ← — in such a language → and ← are one mark, as many as the key's.
      const rtl = RTL_LANGUAGES.has(l.id)
      for (const [k, v] of entries(l.bundle)) {
        for (const m of MARKS) {
          if (m === '→' && rtl) {
            const [have, want] = [nfc(v), nfc(k)].map((x) => count(x, '→') + count(x, '←'))
            if (have !== want) out.push(`${l.id}: ${BUNDLE(l)}: ${J(k)} has ${have} × → or ←, its key ${want} (written right to left: → and ← are one mark)`)
            continue
          }
          if (count(nfc(v), m) !== count(nfc(k), m)) out.push(`${l.id}: ${BUNDLE(l)}: ${J(k)} has ${count(nfc(v), m)} × ${m}, its key ${count(nfc(k), m)}`)
        }
        if (v.includes('～') || v.includes('・')) out.push(`${l.id}: ${BUNDLE(l)}: ${J(k)} writes ～ or ・ for ~ or ·`)
        if (v.includes(ANO_TELEIA)) out.push(teleia(BUNDLE(l), J(k)))
      }
      for (const [k, en, v] of nlsEntries(s, l)) {
        for (const m of NLS_MARKS) if (count(nfc(v), m) !== count(nfc(en), m)) out.push(`${l.id}: ${NLS(l)}: ${k} has ${count(nfc(v), m)} × ${m}, the English ${count(nfc(en), m)}`)
        if (v.includes('～')) out.push(`${l.id}: ${NLS(l)}: ${k} writes ～ for ~`)
        if (v.includes(ANO_TELEIA)) out.push(teleia(NLS(l), k))
      }
      return out
    },
  },
  T5: {
    title: 'the code — backtick spans, tokenPace ids, codicons, command targets and paragraphs as the key has them; the manifest\'s links, fences and JSON examples too',
    rule: (s, l) => {
      const out: string[] = []
      const same = (what: string, f: (x: string) => unknown, file: string, key: string, en: string, v: string): void => {
        if (J(f(v)) !== J(f(en))) out.push(`${l.id}: ${file}: ${key} — the ${what} differ: ${J(f(v))}, the English ${J(f(en))}`)
      }
      for (const [k, v] of entries(l.bundle)) {
        const key = J(k)
        same('backtick spans', spans, BUNDLE(l), key, k, v)
        same('tokenPace ids', ids, BUNDLE(l), key, k, v)
        same('codicons', codicons, BUNDLE(l), key, k, v)
        same('command targets', commandTargets, BUNDLE(l), key, k, v)
        same('paragraphs', paragraphs, BUNDLE(l), key, k, v)
      }
      const words = new Set(NLS_SPANS_READ_AS_WORDS.map(([w]) => w))
      for (const [k, en, v] of nlsEntries(s, l)) {
        same('setting links', settingLinks, NLS(l), k, en, v)
        same('command links', commandLinks, NLS(l), k, en, v)
        same('fences', (x) => count(x, '```'), NLS(l), k, en, v)
        same('paragraphs', paragraphs, NLS(l), k, en, v)
        same('JSON examples', jsonBlocks, NLS(l), k, en, v)
        same('tokenPace ids', ids, NLS(l), k, en, v)
        same('codicons', codicons, NLS(l), k, en, v)
        same('command targets', commandTargets, NLS(l), k, en, v)
        // Every span that is code stays; a span that is words may be translated, but none is dropped or added.
        const have = spans(v)
        const code = spans(en).filter((x) => !words.has(x))
        const left = [...have]
        const lost = code.filter((x) => { const i = left.indexOf(x); if (i < 0) return true; left.splice(i, 1); return false })
        if (lost.length > 0 || have.length !== spans(en).length) {
          out.push(`${l.id}: ${NLS(l)}: ${k} — the backtick spans differ: ${J(have)}, the English ${J(spans(en))}${lost.length ? ` (lost: ${J(lost)})` : ''}`)
        }
      }
      return out
    },
  },
  T6: {
    title: 'the page\'s words — no <, >, " or & in a translation of a webviewWords() key',
    rule: (s, l) => s.pageWords.filter((k) => typeof l.bundle?.[k] === 'string' && /[<>"&]/.test(l.bundle[k]))
      .map((k) => `${l.id}: ${BUNDLE(l)}: ${J(k)} is a word of the page and its translation carries markup: ${J(l.bundle![k])}`),
  },
  T7: {
    title: 'the tone — no exclamation mark (! ¡ ！) in any value; the manifest keeps only the English\'s own',
    rule: (s, l) => [
      ...entries(l.bundle).filter(([, v]) => /[!¡！]/.test(v)).map(([k, v]) => `${l.id}: ${BUNDLE(l)}: ${J(k)} exclaims: ${J(v)}`),
      ...nlsEntries(s, l).filter(([, en, v]) => /[¡！]/.test(v) || count(v, '!') !== count(en, '!'))
        .map(([k]) => `${l.id}: ${NLS(l)}: ${k} exclaims where the English does not`),
    ],
  },
  T8: {
    title: 'the tables — a key that starts with "| " keeps its pipes',
    rule: (s, l) => entries(l.bundle).filter(([k, v]) => k.startsWith('| ') && count(v, '|') !== count(k, '|'))
      .map(([k, v]) => `${l.id}: ${BUNDLE(l)}: ${J(k)} has ${count(v, '|')} pipes, its key ${count(k, '|')}`),
  },
  T9: {
    title: 'no English left — proper names and code excepted',
    rule: (s, l) => {
      const out: string[] = []
      const left = (en: string, v: string): string | null => {
        const [key, value] = withoutFieldIds(en, v)
        return NON_LATIN.has(l.id) ? nonLatinLeft(value) : latinLeft(key, value)
      }
      for (const [k, v] of entries(l.bundle)) {
        const why = left(k, v)
        if (why) out.push(`${l.id}: ${BUNDLE(l)}: ${J(k)} ${why}`)
      }
      for (const [k, en, v] of nlsEntries(s, l)) {
        // 2.0 P7 (§7a Q1): the product's name is the English in every language — T10 holds it so — however long it grows
        // ("Token Pace — Claude Code, Codex & Gemini CLI", 44 characters); every other value of 40 or more is prose.
        if (en.length >= 40 && v === en && !PRODUCT_NAME_NLS_KEYS.includes(k)) { out.push(`${l.id}: ${NLS(l)}: ${k} is still the English text`); continue }
        const why = left(en, v)
        if (why) out.push(`${l.id}: ${NLS(l)}: ${k} ${why}`)
      }
      return out
    },
  },
  T10: {
    title: 'the registry — the files name a shipped language; its language names translated, the native names and the product\'s name as they are',
    rule: (s, l) => {
      const out: string[] = []
      if (!isLanguageId(l.id)) out.push(`${l.id}: no language of the registry (src/languages.ts) has this id — a file named after it is never read`)
      else if (l.id === 'en') out.push('en: English is the source — its words are the keys and package.nls.json; no file may be named after it')
      if (l.bundle) {
        for (const { english } of s.names) {
          const v = l.bundle[english]
          // 1.11 A3 rule 11 (a): a name the ledger has just added may be absent while the language's list names it `translate`.
          if (v === undefined && translatePending(l, english)) continue
          // 1.11 A3 rule 11 (b): a name the language writes as the English does, by LANGUAGE_NAME_AS_ENGLISH only.
          const asEnglish = LANGUAGE_NAME_AS_ENGLISH.some(([id, name]) => id === l.id && name === english)
          if (typeof v !== 'string' || v === '' || (v === english && !asEnglish)) out.push(`${l.id}: ${BUNDLE(l)}: the language name ${J(english)} is not translated`)
        }
      }
      if (l.nls) {
        for (const e of LANGUAGES) {
          if (l.nls[`config.language.enum.${e.id}`] !== e.native) out.push(`${l.id}: ${NLS(l)}: config.language.enum.${e.id} is not the native name ${J(e.native)}`)
        }
        for (const key of PRODUCT_NAME_NLS_KEYS) {
          if (l.nls[key] !== s.english[key]) out.push(`${l.id}: ${NLS(l)}: ${key} is not the English ${J(s.english[key])}`)
        }
      }
      return out
    },
  },
  T11: {
    title: 'the English quotes — the keep-warm consent quotes the terms and the line verbatim; a quoted {n} stays between quotation marks',
    rule: (s, l) => {
      if (!l.bundle) return []
      const out: string[] = []
      const detail = installed(l.bundle, () => new KeepWarmConsent(noMemento, () => undefined, { line: KEEP_WARM_LINE }).disclosure())
      if (!detail.includes(KEEP_WARM_TERMS_PASSAGE)) out.push(`${l.id}: ${BUNDLE(l)}: the keep-warm consent no longer quotes the terms passage verbatim`)
      if (!detail.includes(KEEP_WARM_LINE)) out.push(`${l.id}: ${BUNDLE(l)}: the keep-warm consent no longer quotes the line ${J(KEEP_WARM_LINE)} verbatim`)
      for (const [k, v] of entries(l.bundle)) {
        for (const ph of new Set(placeholders(k))) {
          if (quoted(k, ph) && !quoted(v, ph)) out.push(`${l.id}: ${BUNDLE(l)}: ${J(k)} quotes ${ph}; its translation does not stand it between quotation marks`)
        }
      }
      return out
    },
  },
  T12: {
    title: 'the freshness — every manifest translation was made from today\'s English (scripts/nls-sources.mjs --check)',
    // 1.10 B1: the script calls a key on the pending list pending, not stale; with PENDING_ALLOWED false it runs --strict.
    rule: (_s, l) => freshness(l.root, !l.pendingAllowed).filter((p) => p.startsWith(`${l.id}: `)),
  },
  T13: {
    title: 'the weekday words — Sun … Sat translated in four characters or fewer, as a reader sees them (grapheme clusters; the heat map\'s rows)',
    rule: (s, l) => {
      if (!l.bundle) return []
      const shown = installed(l.bundle, () => weekdayWords())
      // 1.11 A3 rule 2: grapheme clusters, not code points — the column holds what a reader sees (शुक्र: 2, not 5).
      return shown.map((w, i) => [s.weekdays[i], w]).filter(([, w]) => graphemes(w) > 4 || w.length === 0)
        .map(([en, w]) => `${l.id}: ${BUNDLE(l)}: ${J(en)} is ${J(w)}, ${graphemes(w)} characters`)
    },
  },
  T14: {
    title: 'the pending list — its keys in today\'s English and the German parts, the ledger applied to its end, none for German, none once PENDING_ALLOWED is false (1.10 B1)',
    rule: (s, l) => {
      const file = PENDING_FILE(l.id)
      if (l.unreadable.includes(file)) return [`${l.id}: ${file} is not a JSON object`]
      const p = l.pending
      // No list: the language has done everything the ledger asks (its package deletes the list at the end).
      if (!p) return []
      const out: string[] = []
      if (l.id === 'de') out.push(`de: ${file} exists — German is written by the package that changes the English, never pending`)
      if (!l.pendingAllowed) out.push(`${l.id}: ${file} is left — at the join (PENDING_ALLOWED = false) no language has a pending key`)
      if (p.v !== 1) out.push(`${l.id}: ${file}: v is ${J(p.v)}, not 1`)
      if (!Number.isInteger(p.applied) || p.applied < 0) out.push(`${l.id}: ${file}: applied ${J(p.applied)} is no count of entries`)
      else if (l.ledger !== null && p.applied !== l.ledger) {
        out.push(`${l.id}: ${file} has ${p.applied} of the ledger's ${l.ledger} entries applied — run node scripts/l10n-rekey.mjs`)
      }
      const keys = new Set(s.keys)
      if (!isTable(p.bundle)) out.push(`${l.id}: ${file}: bundle is not an object`)
      else {
        for (const [k, e] of Object.entries(p.bundle)) {
          if (!keys.has(k)) out.push(`${l.id}: ${file}: ${J(k)} is no key of src/ (any more)`)
          if (!isTable(e) || !Array.isArray(e.parts) || e.parts.length === 0 || !['translate', 'review'].includes(e.state as string)) {
            out.push(`${l.id}: ${file}: ${J(k)} is no { parts, state, why } entry`)
            continue
          }
          for (const part of e.parts) {
            if (!(PARTS as readonly string[]).includes(part) || !s.germanParts[part as Part].includes(k)) {
              out.push(`${l.id}: ${file}: ${J(k)} is listed for the ${part} part, and l10n/parts/${part}.de.json does not have it`)
            } else if (e.state === 'review' && !own(l.parts[part] ?? {}, k)) {
              out.push(`${l.id}: ${file}: ${J(k)} is listed for review, and l10n/parts/${part}.${l.id}.json has no value to review`)
            }
          }
        }
      }
      if (!isTable(p.nls)) out.push(`${l.id}: ${file}: nls is not an object`)
      else {
        for (const [k, e] of Object.entries(p.nls)) {
          if (!own(s.english, k)) out.push(`${l.id}: ${file}: ${k} is no key of package.nls.json (any more)`)
          if (!isTable(e) || !['translate', 'review'].includes(e.state as string)) out.push(`${l.id}: ${file}: ${k} is no { state, why } entry`)
        }
      }
      return out
    },
  },
  T15: {
    title: 'the bar\'s examples — every example a setting quotes (the reset formats, the densities, the summary periods, the hour cycles) is what the status bar prints for the documented fixture, in the language\'s words and formats (1.10 B3)',
    // A pending manifest key is exempt: the ledger changed its English, and the language's package writes it again.
    rule: (_s, l) => (l.nls ? barExampleProblems(l.id, NLS(l), l.nls, l.bundle, (k) => nlsPending(l, k)) : []),
  },
  T16: {
    title: 'the direction — no bidi control, no digit of another script, no presentation form, placeholders as {n} (1.13 A4)',
    // Every value, a pending manifest key's among them: the English carries none of the four, so neither may a value
    // that is still the English or a translation of the English before its change.
    rule: (s, l) => {
      const out: string[] = []
      const check = (file: string, key: string, en: string, v: string): void => {
        for (const [what, find] of T16_CLAUSES) {
          const extra = beyond(find(v), find(en))
          if (extra.length > 0) out.push(`${l.id}: ${file}: ${key} writes ${what}: ${extra.map(shown).join(' ')}`)
        }
      }
      for (const [k, v] of entries(l.bundle)) check(BUNDLE(l), J(k), k, v)
      for (const [k, v] of Object.entries(l.nls ?? {})) if (typeof v === 'string') check(NLS(l), k, s.english[k] ?? '', v)
      return out
    },
  },
  T17: {
    title: 'the wraps — a hard-wrapped value keeps the English\'s line count, each line at most 100 characters; a paragraph value and a manifest value with a line break inside a paragraph keep the English\'s line count; a value whose English is one line stays one line (1.14 B3; Review 1 F3)',
    // A key on the pending list is exempt while it is listed: its English changed, or the ledger asks the language to
    // re-wrap it (1.14 P1's review entries), and its package writes it again.
    // 1.14 Review 1 F3: a value whose English holds no line break holds none — a translation that hard-wraps a one-line
    // value passed every rule before (T5 holds the paragraph breaks only); none does today.
    rule: (s, l) => {
      const out: string[] = []
      for (const [k, v] of entries(l.bundle)) {
        if (pendingKey(l, k) !== null) continue
        if (!k.includes('\n')) {
          if (v.includes('\n')) out.push(`${l.id}: ${BUNDLE(l)}: ${J(k)} has ${v.split('\n').length} line(s), its key one — a value whose English is one line stays one line`)
          continue
        }
        const want = k.split('\n')
        const have = v.split('\n')
        const hard = want.every((x) => graphemes(x) <= HARD_WRAP_MAX)
        if (have.length !== want.length) {
          out.push(`${l.id}: ${BUNDLE(l)}: ${J(k)} has ${have.length} line(s), its key ${want.length} — ${hard ? 'a hard-wrapped value' : 'a paragraph value'} keeps the English's line count`)
        }
        if (!hard) continue
        have.forEach((x, i) => {
          if (graphemes(x) > HARD_WRAP_MAX) out.push(`${l.id}: ${BUNDLE(l)}: ${J(k)}: line ${i + 1} has ${graphemes(x)} characters, more than ${HARD_WRAP_MAX}`)
        })
      }
      for (const [k, en, v] of nlsEntries(s, l)) {
        if (!en.includes('\n')) {
          if (v.includes('\n')) out.push(`${l.id}: ${NLS(l)}: ${k} has ${v.split('\n').length} line(s), the English one — a value whose English is one line stays one line`)
          continue
        }
        if (!en.replace(/\n\n/g, '').includes('\n')) continue
        const [have, want] = [v, en].map((x) => x.split('\n').length)
        if (have !== want) out.push(`${l.id}: ${NLS(l)}: ${k} has ${have} line(s), the English ${want} — a line break inside a paragraph (a fenced example, a list of links) stays`)
      }
      return out
    },
  },
}

/** T12 runs the script as the gate does, once per directory and mode: its problems, one per line, "<id>: <key> — …". */
const FRESHNESS = new Map<string, string[]>()
function freshness(root: string, strict = false): string[] {
  const cacheKey = `${strict ? 'strict' : 'check'}:${root}`
  const hit = FRESHNESS.get(cacheKey)
  if (hit) return hit
  const args = strict ? ['--check', '--strict'] : ['--check']
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'nls-sources.mjs'), ...args], { cwd: root, encoding: 'utf8' })
  const lines = r.stderr.split('\n').filter((x) => x.startsWith('nls-sources: ') && !x.includes('translate the named keys')).map((x) => x.slice('nls-sources: '.length))
  if (r.status !== 0 && lines.length === 0) lines.push(`?: nls-sources.mjs ${args.join(' ')} failed: ${r.stderr}`)
  FRESHNESS.set(cacheKey, lines)
  return lines
}

// ---------------------------------------------------------------------------
// The repository: every language on disk, every rule
// ---------------------------------------------------------------------------

const ON_DISK = languagesOnDisk()

test('the frame runs over the languages on disk — German among them — and English has no file of its own (1.9 B3)', () => {
  assert.ok(ON_DISK.includes('de'), `no German files found: ${J(ON_DISK)}`)
  assert.equal(ON_DISK.includes('en'), false)
  // 1.11 P8 (A8): at the join the frame measures every language of the registry but English — German and the twenty-four.
  // 1.12 P1 (pinned and changed: at the join only): every language has its files since 1.11's join, and 1.12's lists at
  // cursor 0 take none away — the frame measures the twenty-five on the build branch too.
  // 1.13 P1 (pinned and changed: every language of the registry but English, twenty-five): the registry gains Arabic,
  // Hebrew and Persian with P2, and their files one package at a time (N1–N3) — until the join a language of NEW_IN_1_13
  // may have no file yet; every other language of the registry has its files, and at the join (P7) every one has.
  const unwritten = LANGUAGE_IDS.filter((id) => id !== 'en' && !ON_DISK.includes(id))
  assert.deepEqual(unwritten.filter((id) => !NEW_IN_1_13.some(([n]) => n === id)), [], 'a language of 1.12 has no files')
  if (!PENDING_ALLOWED) assert.deepEqual(unwritten, [], `at the join every language is written: ${unwritten.join(', ')} is not`)
  // In the registry's order, and no file named after a language the registry does not have.
  assert.deepEqual(ON_DISK, LANGUAGE_IDS.filter((id) => id !== 'en' && ON_DISK.includes(id)))
  assert.ok(ON_DISK.length >= 25, `only ${ON_DISK.length} languages on disk`)
  // 1.10 B1 (pinned and changed: thirteen rules): T14, the pending list, runs over every language too.
  // 1.10 B3 (pinned and changed: fourteen rules): T15, the bar's examples, too — and over the English (below).
  // 1.13 P1 (pinned and changed: fifteen rules): T16, the direction, too.
  // 1.14 P1 (pinned and changed: sixteen rules): T17, the wraps, too.
  assert.deepEqual(Object.keys(RULES), ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12', 'T13', 'T14', 'T15', 'T16', 'T17'])
  // The references are what they claim to be.
  const s = src()
  assert.ok(s.keys.length >= 1000, `only ${s.keys.length} t() keys`)
  assert.ok(s.pageWords.length >= 150 && s.pageWords.every((k) => s.keys.includes(k)), `${s.pageWords.length} page words`)
  assert.deepEqual(s.weekdays, ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'])
  // 1.11 A3 rule 9 (pinned and changed: the literal 14): one name per language of the registry, whatever its size.
  assert.equal(s.names.length, LANGUAGES.length)
  assert.deepEqual(PARTS.map((p) => s.germanParts[p].length > 100), [true, true, true, true])
})

for (const id of ON_DISK) {
  const name = isLanguageId(id) ? `${languageEntry(id).native} (${id})` : id
  for (const [no, { title, rule }] of Object.entries(RULES)) {
    test(`${no} · ${name}: ${title}`, (t) => {
      const problems = rule(src(), loadLang(ROOT, id))
      // 2.1.2 C2 (audit A6-3): T15 holds a manifest's quoted examples to what Intl prints — CLDR 48's words. Under an older
      // CLDR a difference is the runtime's, not the language's: the test is skipped with the reason and what it found.
      if (no === 'T15' && !CLDR_HOLDS && problems.length > 0) {
        t.skip(`${CLDR_SKIP} — ${problems.join(' | ')}`)
        return
      }
      assert.deepEqual(problems, [], `\n${problems.slice(0, 40).join('\n')}${problems.length > 40 ? `\n… and ${problems.length - 40} more` : ''}`)
    })
  }
}

// 1.10 B3: T15 holds the English too — package.nls.json's examples are what the English bar prints.
test(`T15 · English (en): ${RULES.T15.title}`, () => {
  const problems = barExampleProblems('en', 'package.nls.json', src().english, null)
  assert.deepEqual(problems, [], `\n${problems.join('\n')}`)
})

// ---------------------------------------------------------------------------
// Synthetic languages in a temporary directory — each rule once with the mutation it exists to catch
// ---------------------------------------------------------------------------

const TEMP: string[] = []
after(() => { for (const d of TEMP) rmSync(d, { recursive: true, force: true }) })
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'token-pace-lang-'))
  TEMP.push(d)
  return d
}

/**
 * The English turned into a language of another script: every word 語 (or `word`), everything the rules hold
 * kept — the code, the names, the placeholders, the marks, the quotation marks, the paragraphs. 1.13 P1: pseudoText of
 * test/helpers/nls.ts over PROTECTED, the function the pseudo-RTL bundle is made with.
 */
function pseudo(english: string, word: string = '語'): string {
  return pseudoText(english, word, PROTECTED)
}
/**
 * 1.11 A3 rule 10: the word of the `deva` fixture — Hindi's short Friday as ICU writes it, two grapheme clusters and five
 * code points (श ु क ् र), so every weekday word of the fixture is one a reader sees as two characters.
 */
export const DEVA_WORD = 'शुक्र'

function writeJson(file: string, table: Record<string, string>): void {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, `${JSON.stringify(table, null, 2)}\n`, 'utf8')
}

/**
 * A synthetic language `id` in a directory of its own: the English manifest, the four parts (the
 * German's keys), the bundle merged from them, the manifest's translation and its freshness record
 * (made by the script, as a translation package makes it). `german`: the German's words under
 * another id — a Latin-script language that passes every rule; `pseudo`: the English as 語 — a
 * language of another script that passes every rule; `deva` (1.11 A3 rule 10): the English as शुक्र,
 * meant for the id `hi` — Devanagari, whose words are longer in code points than on the screen; `arab` (1.13 A4 rule 6):
 * the English as كلمة with every → turned ←, meant for the id `ar` — a script written right to left, the texts of
 * pseudoRtlBundle() (test/helpers/nls.ts), which the isolate test and the harness install too.
 */
type FixtureKind = 'german' | 'pseudo' | 'deva' | 'arab'
const BASES = new Map<string, string>()
function fixture(kind: FixtureKind, id: string): string {
  const cacheKey = `${kind}:${id}`
  let base = BASES.get(cacheKey)
  if (!base) {
    base = tempDir()
    const s = src()
    const germanBundle = readTable(join(ROOT, 'l10n', 'bundle.l10n.de.json'))
    const germanNls = readTable(join(ROOT, 'package.nls.de.json'))
    writeJson(join(base, 'package.nls.json'), s.english)
    const merged: Record<string, string> = {}
    // 1.11 P2: a language name German writes as the English (LANGUAGE_NAME_AS_ENGLISH — Hindi) is German's alone; under
    // another id the fixture writes it as a word of its own, as that language's translation would.
    const germanWord = (k: string): string => (id !== 'de' && germanBundle[k] === k && LANGUAGE_NAME_AS_ENGLISH.some(([lang, name]) => lang === 'de' && name === k) ? `${k}-Sprache` : germanBundle[k])
    // 1.13 P1: the `arab` texts are pseudoRtl's, the very ones pseudoRtlBundle() hands the isolate test and the harness.
    const other = (en: string): string => (kind === 'arab' ? pseudoRtl(en) : pseudo(en, kind === 'deva' ? DEVA_WORD : '語'))
    for (const part of PARTS) {
      const table: Record<string, string> = {}
      for (const k of s.germanParts[part]) table[k] = kind === 'german' ? germanWord(k) : other(k)
      writeJson(join(base, 'l10n', 'parts', `${part}.${id}.json`), table)
      Object.assign(merged, table)
    }
    const bundle: Record<string, string> = {}
    for (const k of Object.keys(merged).sort()) bundle[k] = merged[k]
    writeJson(join(base, 'l10n', `bundle.l10n.${id}.json`), bundle)
    const nls: Record<string, string> = {}
    for (const [k, en] of Object.entries(s.english)) {
      nls[k] = kind === 'german' ? germanNls[k] : k.startsWith('config.language.enum.') && k !== 'config.language.enum.auto' ? en : other(en)
    }
    writeJson(join(base, `package.nls.${id}.json`), nls)
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'nls-sources.mjs'), id], { cwd: base, encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    BASES.set(cacheKey, base)
  }
  const dir = tempDir()
  cpSync(base, dir, { recursive: true })
  return dir
}

/** Edits one JSON file of a fixture in place. */
function edit(dir: string, file: string, change: (t: Record<string, string>) => void): void {
  const path = join(dir, file)
  const t = readTable(path)
  change(t)
  writeFileSync(path, `${JSON.stringify(t, null, 2)}\n`, 'utf8')
}

/** Runs one rule over a fixture language; the problems it names. `pendingAllowed` false: as at the join (1.10 B1). */
function run(no: string, dir: string, id: string, pendingAllowed: boolean = PENDING_ALLOWED): string[] {
  return RULES[no].rule(src(), loadLang(dir, id, pendingAllowed))
}

/** A key of the German bundle the mutation can work on: the first one `pick` accepts. */
function keyWhere(pick: (key: string) => boolean): string {
  const k = src().keys.find(pick)
  assert.ok(k, 'no key for the mutation')
  return k
}

/** The bundle and the part that hold a key must change together: the merge would refuse them apart. */
function editKey(dir: string, id: string, key: string, change: (value: string) => string | undefined): void {
  for (const f of [`l10n/bundle.l10n.${id}.json`, ...PARTS.map((p) => `l10n/parts/${p}.${id}.json`)]) {
    edit(dir, f, (t) => {
      if (!(key in t)) return
      const next = change(t[key])
      if (next === undefined) delete t[key]
      else t[key] = next
    })
  }
}

/** The mutation fails the rule, and names the language and the key; the unbroken fixture passes it. */
function caught(no: string, dir: string, id: string, clean: string, ...needles: string[]): void {
  caughtAs(PENDING_ALLOWED, no, dir, id, clean, ...needles)
}
/** `caught`, with the rules reading pending lists or not (1.10 B1: the build branch, or the join) whatever PENDING_ALLOWED says. */
function caughtAs(pendingAllowed: boolean, no: string, dir: string, id: string, clean: string, ...needles: string[]): void {
  assert.deepEqual(run(no, clean, id, pendingAllowed), [], `${no} fails the unbroken ${id} fixture`)
  const problems = run(no, dir, id, pendingAllowed)
  assert.ok(problems.length > 0, `${no} did not catch the mutation`)
  for (const needle of [`${id}: `, ...needles]) {
    assert.ok(problems.some((p) => p.includes(needle)), `${no} does not name ${J(needle)}:\n${problems.join('\n')}`)
  }
}

test('the four synthetic languages — the German under fr, the English as 語 under ja, the English as शुक्र under hi, the English as كلمة under ar — pass every rule (1.11 A3 rule 10: the third; 1.13 A4 rule 6: the fourth)', () => {
  // 1.13 P1 (pinned and changed: three synthetic languages): the `arab` fixture joins, written right to left.
  for (const [kind, id] of [['german', 'fr'], ['pseudo', 'ja'], ['deva', 'hi'], ['arab', 'ar']] as const) {
    const dir = fixture(kind, id)
    // 1.10 B3: but T15, which reads the bar under the id's own locale — the German's “Mo 06:00” is not what a French bar
    // prints (“lun. 06:00”), nor 語 a Japanese weekday. T15 runs over the real files and its own fixtures (below).
    // 1.11 P1: and T10 for `hi` until the registry has it (1.11 P2) — T10 names a file after no registry id, by design.
    // 1.13 P1: and for `ar` until the registry has it (1.13 P2), the same way.
    const rules = Object.keys(RULES).filter((x) => x !== 'T15' && (x !== 'T10' || isLanguageId(id)))
    for (const no of rules) assert.deepEqual(run(no, dir, id), [], `${no} fails the unbroken ${kind} fixture ${id}`)
  }
  assert.ok(isLanguageId('hi') || run('T10', fixture('deva', 'hi'), 'hi').every((p) => p.startsWith('hi: no language of the registry')),
    'T10 names something of the deva fixture beyond its unregistered id')
  assert.ok(isLanguageId('ar') || run('T10', fixture('arab', 'ar'), 'ar').every((p) => p.startsWith('ar: no language of the registry')),
    'T10 names something of the arab fixture beyond its unregistered id')
})

test('T1 catches a bundle key gone, a key src/ does not have, and a manifest out of order', () => {
  const clean = fixture('pseudo', 'ja')
  const key = keyWhere((k) => k === 'Refresh')
  const dir = fixture('pseudo', 'ja')
  edit(dir, 'l10n/bundle.l10n.ja.json', (t) => { delete t[key]; t['A key no source has'] = '語' })
  caught('T1', dir, 'ja', clean, 'no translation of "Refresh"', '"A key no source has" is no key of src/')
  const order = fixture('pseudo', 'ja')
  edit(order, 'package.nls.ja.json', (t) => {
    const { displayName, ...rest } = t
    for (const k of Object.keys(t)) delete t[k]
    Object.assign(t, rest, { displayName })
  })
  caught('T1', order, 'ja', clean, 'not in its order')
})

test('T2 catches a key deleted from one Polish part (§3 B3\'s mutation)', () => {
  const clean = fixture('pseudo', 'pl')
  const dir = fixture('pseudo', 'pl')
  const key = src().germanParts.model[0]
  edit(dir, 'l10n/parts/model.pl.json', (t) => { delete t[key] })
  caught('T2', dir, 'pl', clean, 'l10n/parts/model.pl.json', `no translation of ${J(key)}`)
})

test('T3 catches a {1} lost in one French value (§3 B3\'s mutation)', () => {
  const clean = fixture('german', 'fr')
  const key = keyWhere((k) => k.includes('{1}') && !k.includes('{2}'))
  const dir = fixture('german', 'fr')
  editKey(dir, 'fr', key, (v) => v.replace('{1}', ''))
  caught('T3', dir, 'fr', clean, J(key))
})

test('T4 catches ～ for ~ in Japanese (§3 B3\'s mutation)', () => {
  const clean = fixture('pseudo', 'ja')
  const key = keyWhere((k) => k.includes('~'))
  const dir = fixture('pseudo', 'ja')
  editKey(dir, 'ja', key, (v) => v.replace('~', '～'))
  caught('T4', dir, 'ja', clean, J(key), '× ~')
})

test('T5 catches a translated setting value in backticks, a setting id lost, a manifest span translated and a codicon lost', () => {
  const clean = fixture('german', 'fr')
  const tick = keyWhere((k) => /`[a-z]+`/.test(k))
  const id = keyWhere((k) => /tokenPace\.[a-z]/.test(k) && !/`[^`]*tokenPace/.test(k) && k !== tick)
  const dir = fixture('german', 'fr')
  editKey(dir, 'fr', tick, (v) => v.replace(/`([a-z]+)`/, '`$1-traduit`'))
  editKey(dir, 'fr', id, (v) => v.replace(/tokenPace\.[A-Za-z0-9_.]*[A-Za-z0-9_]/, 'le réglage'))
  caught('T5', dir, 'fr', clean, J(tick), J(id), 'backtick spans', 'tokenPace ids')
  // The bundle's keys carry no codicon today; the manifest's examples do (`$(history)`).
  const nls = fixture('german', 'fr')
  edit(nls, 'package.nls.fr.json', (t) => {
    t['config.pace.sensitivity.description'] = t['config.pace.sensitivity.description'].replace('`custom`', '`personnalisé`')
    t['config.showAgeInItem.enum.always'] = t['config.showAgeInItem.enum.always'].replace(/\$\([a-z-]+\)/, '')
  })
  caught('T5', nls, 'fr', clean, 'config.pace.sensitivity.description', 'lost: ["custom"]', 'config.showAgeInItem.enum.always', 'codicons')
})

test('T6 catches markup in a translation of one of the page\'s words — each of <, >, " and & on its own', () => {
  const clean = fixture('pseudo', 'ja')
  const dir = fixture('pseudo', 'ja')
  const words = src().pageWords.slice(0, 4)
  words.forEach((k, i) => editKey(dir, 'ja', k, (v) => `${v} ${'<>"&'[i]} 語`))
  caught('T6', dir, 'ja', clean, ...words.map((k) => J(k)))
})

test('T7 catches an exclamation mark — ！ in Japanese, ! in French', () => {
  const ja = fixture('pseudo', 'ja')
  const cleanJa = fixture('pseudo', 'ja')
  editKey(ja, 'ja', 'Refresh', (v) => `${v}！`)
  caught('T7', ja, 'ja', cleanJa, '"Refresh"')
  const fr = fixture('german', 'fr')
  const cleanFr = fixture('german', 'fr')
  edit(fr, 'package.nls.fr.json', (t) => { t.description = `${t.description}!` })
  caught('T7', fr, 'fr', cleanFr, 'description')
})

test('T8 catches a table header row that lost a pipe', () => {
  const clean = fixture('german', 'fr')
  const key = keyWhere((k) => k.startsWith('| '))
  const dir = fixture('german', 'fr')
  editKey(dir, 'fr', key, (v) => v.replace(/ \| [^|]+ \|$/, ' |'))
  caught('T8', dir, 'fr', clean, J(key))
})

test('T9 catches a copied English sentence — in a French value (§3 B3\'s mutation), in a Japanese one, in a manifest entry', () => {
  const cleanFr = fixture('german', 'fr')
  const key = keyWhere((k) => k === 'Not enough data for a summary yet.')
  const fr = fixture('german', 'fr')
  editKey(fr, 'fr', key, () => 'Not enough data for a summary yet.')
  caught('T9', fr, 'fr', cleanFr, J(key), 'is its own key')
  // A sentence of the English inside an otherwise French value.
  const inside = fixture('german', 'fr')
  editKey(inside, 'fr', key, (v) => `${v} Not enough data for a summary.`)
  caught('T9', inside, 'fr', cleanFr, J(key), 'four English words in a row')
  const cleanJa = fixture('pseudo', 'ja')
  const ja = fixture('pseudo', 'ja')
  editKey(ja, 'ja', key, () => '語: not enough data yet')
  caught('T9', ja, 'ja', cleanJa, J(key), 'three Latin words in a row')
  const nls = fixture('german', 'fr')
  edit(nls, 'package.nls.fr.json', (t) => { t.description = readTable(join(ROOT, 'package.nls.json')).description })
  caught('T9', nls, 'fr', cleanFr, 'package.nls.fr.json: description')
})

// 1.13 P6 (pinned and changed: FIELD_IDS_OF_A_KEY is empty — §3 B3, §7a Q17): 1.12's key writes its ids as code, so
// the list holds nothing and this guard's own cases run on a synthetic key and a synthetic list of the same shape; the
// real key is held by T9 with no exception — its ids in backticks pass as code, the bare ids of 1.12 fail again.
test('T9 lets the field ids a key lists stand in a language of another script — on a synthetic key since 1.13 B3 retired the one real entry —, catches English beside them and the same words in another key, and holds the SMTP hint whose ids are code now (1.12 O2; 1.13 B3)', () => {
  // The list is empty, and "every key of the list is a bundle key" holds of it (as it will of a later entry).
  assert.deepEqual([...FIELD_IDS_OF_A_KEY], [])
  for (const [k] of FIELD_IDS_OF_A_KEY) assert.ok(src().keys.includes(k), `${J(k)} is not a key of the bundle`)
  // The mechanism, on a synthetic list: whole words only — alphabet, betas and gammas are none of the ids —, and the ids
  // of a key stay English words in every other key.
  const synthetic = fieldIdPatterns([['Set alpha, beta and gamma in tokenPace.synthetic first.', ['alpha', 'beta', 'gamma'], 'a synthetic key naming three field ids']])
  const key = 'Set alpha, beta and gamma in tokenPace.synthetic first.'
  assert.deepEqual(wordsOf(withoutFieldIds(key, 'vor alpha nach alphabet betas gammas beta', synthetic)[1]), ['vor', 'nach', 'alphabet', 'betas', 'gammas'])
  assert.deepEqual(withoutFieldIds('another key', 'alpha beta gamma', synthetic), ['another key', 'alpha beta gamma'])
  assert.deepEqual(withoutFieldIds(key, 'alpha beta gamma'), [key, 'alpha beta gamma'], 'the real (empty) list takes nothing out')
  // The SMTP hint of 1.13: its ids are code spans, which T9's PROTECTED takes out — O2's Japanese, Korean and Russian
  // values with the backticks pass without an exception.
  const smtp = 'Set `host`, `user`, `from` and `to` in tokenPace.notifications.email first.'
  assert.ok(src().keys.includes(smtp), 'the SMTP hint is not a key of the bundle')
  assert.equal(src().keys.includes('Set host, user, from and to in tokenPace.notifications.email first.'), false, '1.12\'s key is still in src/')
  const clean = fixture('pseudo', 'ja')
  for (const value of [
    '先に tokenPace.notifications.email で `host`、`user`、`from`、`to` を設定してください。',
    '먼저 tokenPace.notifications.email에서 `host`, `user`, `from`, `to`를 설정하십시오.',
    'Сначала задайте `host`, `user`, `from` и `to` в tokenPace.notifications.email.',
  ]) {
    const dir = fixture('pseudo', 'ja')
    editKey(dir, 'ja', smtp, () => value)
    assert.deepEqual(run('T9', dir, 'ja'), [], value)
  }
  // 1.13 B3's mutation, on the value: the ids bare again (1.12's form) read as three Latin words in a row — the list is empty.
  const bare = fixture('pseudo', 'ja')
  editKey(bare, 'ja', smtp, () => '先に tokenPace.notifications.email で host、user、from、to を設定してください。')
  caught('T9', bare, 'ja', clean, J(smtp), 'three Latin words in a row: "host user from"')
  const beside = fixture('pseudo', 'ja')
  editKey(beside, 'ja', smtp, () => '先に `host`、`user`、`from`、`to` in the settings を設定してください。')
  caught('T9', beside, 'ja', clean, J(smtp), 'three Latin words in a row: "in the settings"')
  const other = keyWhere((k) => k === 'Not enough data for a summary yet.')
  const elsewhere = fixture('pseudo', 'ja')
  editKey(elsewhere, 'ja', other, (v) => `${v} host user from`)
  caught('T9', elsewhere, 'ja', clean, J(other), 'three Latin words in a row: "host user from"')
})

/**
 * Review L 1.12, finding 1 (the lead, before the fix pass): no rule held what a language KEEPS — T9 takes the names of
 * SAME_IN_EVERY_LANGUAGE out before it compares, so a translated "Telegram" or a « sécurité » for macOS's `security` tool
 * passed (the common part's mutations M5 and M9), and nothing read the notification texts for a markdown mark (M10). The
 * two tests below hold it over every language on disk: (1) a name of NAMES_OF_1_12 and the word `security` stand in a
 * value at least as often as in its key — a name may be repeated, never lost; (2) the host part's notification texts (the
 * ledger's n=59–75: the six titles, the nine event sentences, the test message and its answer — P7-D3: they go to chat
 * services as they are) carry no `*`, `_`, `~` or backtick the key does not have. The brief's 1.12 section says so.
 */
// 1.13 P1: `security` is test/helpers/nls.ts's KEPT_WORDS, which the pseudo-RTL text keeps too.
const KEPT_NAMES: ReadonlyArray<string> = [...NAMES_OF_1_12.map(([w]) => w), ...KEPT_WORDS]
/**
 * 1.13 E1 rule 3, A4 rule 8 (P1 — pinned and changed: the texts read from the live ledger, l10n/rekey.json's `add`
 * entries of the host part with n 59–75): `l10n-rekey.mjs --start a09a405` empties the ledger, and a guard that read its
 * texts from there would then check no text and pass. The seventeen keys are copied once from `git show
 * a09a405:l10n/rekey.json` (1.12's ledger, base d39c2df: n=59–75, kind add, part host) — a literal of history from here
 * on; a test holds that there are seventeen and that each is a key of the English bundle.
 */
export const NOTIFY_TEXT_KEYS_1_12: ReadonlyArray<string> = [
  'Token Pace: {0} is waiting for you',
  'Token Pace: a long turn finished',
  'Token Pace: quota threshold reached',
  'Token Pace: quota exhausted',
  'Token Pace: quota window reset',
  'Token Pace: quota runs out before its reset',
  '{0} is waiting for your permission (since {1}).',
  '{0} is waiting for your answer (since {1}).',
  '{0} finished a turn at {1}, after at least {2}.',
  '{0}, {1} window: {2} used — resets at {3}.',
  '{0}, {1} window: {2} used.',
  '{0}, {1} window: exhausted — resets at {2}.',
  '{0}, {1} window: exhausted.',
  '{0}, {1} window: reset at {2} — {3} used in the new window.',
  '{0}, {1} window: {2} used, runs out at {3} — before it resets at {4}.',
  'Token Pace: test message',
  'This channel works: Token Pace can reach it. Sent at {0}.',
]
const MARKDOWN_MARKS: ReadonlyArray<string> = ['*', '_', '~', '`']
/**
 * How often a name stands in a text, whole: no Latin letter or digit joined to it (that would be another word), while a
 * hyphen, a quotation mark or a particle of another script beside it is fine — Korean glues its particles (ntfy에서,
 * BotFather에게), and the name is kept.
 */
function keptCount(text: string, name: string): number {
  return (text.match(new RegExp(`(?<![${LATIN_LETTERS}0-9])${namePattern(name)}(?![${LATIN_LETTERS}0-9])`, 'gu')) ?? []).length
}
/** The notification texts' keys: 1.12's ledger's host-part additions n=59–75, as a literal since 1.13 P1. */
function notifyTextKeys(): string[] {
  return [...NOTIFY_TEXT_KEYS_1_12]
}
/** One language's problems: a name lost from a bundle or manifest value, a markdown mark added to a notification text. */
function keptNamesLeft(s: Source, l: LangFiles, notifyKeys: readonly string[]): string[] {
  const out: string[] = []
  for (const [k, v] of entries(l.bundle)) {
    for (const name of KEPT_NAMES) {
      const want = keptCount(k, name)
      if (want > 0 && keptCount(v, name) < want) out.push(`${l.id}: ${BUNDLE(l)}: ${J(k)} keeps ${name} ${keptCount(v, name)}× — the key ${want}×`)
    }
  }
  for (const [k, en, v] of nlsEntries(s, l)) {
    for (const name of KEPT_NAMES) {
      const want = keptCount(en, name)
      if (want > 0 && keptCount(v, name) < want) out.push(`${l.id}: ${NLS(l)}: ${k} keeps ${name} ${keptCount(v, name)}× — the English ${want}×`)
    }
  }
  for (const k of notifyKeys) {
    const v = l.bundle?.[k]
    if (v === undefined) continue // T1 names a missing key or a missing bundle
    for (const m of MARKDOWN_MARKS) if (v.includes(m) && !k.includes(m)) out.push(`${l.id}: ${BUNDLE(l)}: ${J(k)} carries ${J(m)}, which the key does not — the text goes to a chat service as it is (P7-D3)`)
  }
  return out
}

test('the names of 1.12 and `security` are kept in every language on disk, and the notification texts carry no markdown mark the key lacks (Review L 1.12 finding 1)', () => {
  const s = src()
  const keys = notifyTextKeys()
  // 1.13 P1 (pinned and changed: the count of the live ledger's n=59–75): the literal of history, each a key of the bundle.
  assert.equal(keys.length, 17, 'NOTIFY_TEXT_KEYS_1_12 is the seventeen notification texts of 1.12\'s ledger, n=59–75')
  assert.equal(new Set(keys).size, 17, 'a notification text stands twice in NOTIFY_TEXT_KEYS_1_12')
  for (const k of keys) assert.ok(s.keys.includes(k), `${J(k)} is not a bundle key`)
  assert.equal(KEPT_NAMES.length, 14)
  // Most names stand in the English (STARTTLS was listed before a text used it — P1, E1 rule 2); the check holds the ones that do.
  const standing = KEPT_NAMES.filter((name) => s.keys.some((k) => keptCount(k, name) > 0) || Object.values(s.english).some((en) => keptCount(en, name) > 0))
  assert.ok(standing.length >= 12, `only ${standing.length} of the names stand in an English text: ${J(standing)}`)
  const problems: string[] = []
  for (const id of ON_DISK) problems.push(...keptNamesLeft(s, loadLang(ROOT, id), keys))
  assert.deepEqual(problems, [])
})

test('the kept-names guard catches a translated name, a translated `security` and a markdown mark in a notification text — and lets a repeated name and a hyphenated one pass (the common part\'s M5, M9, M10)', () => {
  const s = src()
  const keys = notifyTextKeys()
  const clean = fixture('german', 'fr')
  assert.deepEqual(keptNamesLeft(s, loadLang(clean, 'fr'), keys), [], 'the German under fr keeps every name')
  const telegram = keyWhere((k) => keptCount(k, 'Telegram') > 0)
  const m5 = fixture('german', 'fr')
  editKey(m5, 'fr', telegram, (v) => v.replace(/Telegram/g, 'Télégram'))
  assert.ok(keptNamesLeft(s, loadLang(m5, 'fr'), keys).some((p) => p.includes(J(telegram)) && p.includes('keeps Telegram 0×')), 'M5: a translated Telegram')
  const security = keyWhere((k) => keptCount(k, 'security') > 0)
  const m9 = fixture('german', 'fr')
  editKey(m9, 'fr', security, (v) => v.replace(/security/g, 'sécurité'))
  assert.ok(keptNamesLeft(s, loadLang(m9, 'fr'), keys).some((p) => p.includes(J(security)) && p.includes('keeps security')), 'M9: a translated security')
  const waiting = keys.find((k) => k.startsWith('{0} is waiting for your permission')) ?? ''
  assert.ok(waiting, 'the agentWaiting sentence is one of the notification texts')
  const m10 = fixture('german', 'fr')
  editKey(m10, 'fr', waiting, (v) => v.replace('{0}', '*{0}*'))
  assert.ok(keptNamesLeft(s, loadLang(m10, 'fr'), keys).some((p) => p.includes(J(waiting)) && p.includes('carries "*"')), 'M10: a markdown mark')
  // A name said twice, or joined by a hyphen (the German's "security-Werkzeug"), is kept.
  const more = fixture('german', 'fr')
  editKey(more, 'fr', telegram, (v) => `${v} Telegram`)
  editKey(more, 'fr', security, (v) => v.replace(/security/, 'security-outil'))
  assert.deepEqual(keptNamesLeft(s, loadLang(more, 'fr'), keys), [])
})

test('T10 catches a file named after no shipped language, an untranslated language name, a translated native name and a translated product name', () => {
  const clean = fixture('german', 'fr')
  const xx = fixture('german', 'xx')
  assert.ok(run('T10', xx, 'xx').some((p) => p.startsWith('xx: no language of the registry')))
  const dir = fixture('german', 'fr')
  editKey(dir, 'fr', 'Japanese', () => 'Japanese')
  edit(dir, 'package.nls.fr.json', (t) => { t['config.language.enum.de'] = 'Allemand'; t.displayName = 'Token Pace — Claude Code et Codex' })
  caught('T10', dir, 'fr', clean, 'the language name "Japanese" is not translated', 'config.language.enum.de', 'displayName')
})

test('T11 catches the terms passage dropped from the consent, and a quoted {0} without its quotation marks', () => {
  const clean = fixture('german', 'fr')
  const terms = keyWhere((k) => k.startsWith('Terms: section 3 of Anthropic'))
  const dir = fixture('german', 'fr')
  editKey(dir, 'fr', terms, (v) => v.replace(/„\{0\}“/, ''))
  caught('T11', dir, 'fr', clean, 'the terms passage')
  const marks = fixture('german', 'fr')
  editKey(marks, 'fr', terms, (v) => v.replace(/„\{0\}“/, '{0}'))
  caught('T11', marks, 'fr', clean, J(terms), 'between quotation marks')
})

test('T12 catches a changed English manifest value without a new record (§3 B3\'s mutation)', () => {
  const clean = fixture('german', 'fr')
  const dir = fixture('german', 'fr')
  edit(dir, 'package.nls.json', (t) => { t['config.language.enum.auto'] = `${t['config.language.enum.auto']} (changed)` })
  caught('T12', dir, 'fr', clean, 'config.language.enum.auto', 'the English changed since its translation')
  // The script is the gate: it exits 1 there, and 0 once the language is recorded again.
  const again = spawnSync(process.execPath, [join(ROOT, 'scripts', 'nls-sources.mjs'), 'fr'], { cwd: dir, encoding: 'utf8' })
  assert.equal(again.status, 0, again.stderr)
  assert.equal(spawnSync(process.execPath, [join(ROOT, 'scripts', 'nls-sources.mjs'), '--check'], { cwd: dir, encoding: 'utf8' }).status, 0)
})

test('T13 catches a weekday word too long for the heat map\'s column', () => {
  const clean = fixture('german', 'fr')
  const dir = fixture('german', 'fr')
  editKey(dir, 'fr', 'Mon', () => 'Montag')
  caught('T13', dir, 'fr', clean, '"Mon" is "Montag"')
})

// ---------------------------------------------------------------------------
// The freshness script itself (scripts/nls-sources.mjs)
// ---------------------------------------------------------------------------

test('nls-sources writes a record in the English\'s key order, and --check names a missing record, an orphan record, a key never recorded and a key gone', () => {
  const dir = tempDir()
  const script = join(ROOT, 'scripts', 'nls-sources.mjs')
  const cli = (...args: string[]): { status: number | null; stdout: string; stderr: string } => {
    const r = spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' })
    return { status: r.status, stdout: r.stdout, stderr: r.stderr }
  }
  writeJson(join(dir, 'package.nls.json'), { b: 'Bee', a: 'Ay', c: 'Sea' })
  writeJson(join(dir, 'package.nls.fr.json'), { b: 'Abeille', a: 'A', c: 'Mer' })
  assert.equal(cli('--check').status, 1, 'a translation without a record is not fresh')
  assert.match(cli('--check').stderr, /fr: package\.nls\.fr\.json has no record/)
  // A tag that is no language — a path among them — writes nothing.
  for (const bad of ['../x', 'FR', 'fr/../../x', '']) {
    const r = cli(bad)
    assert.equal(r.status, 1, `nls-sources ${J(bad)}`)
  }
  assert.equal(existsSync(join(dir, 'l10n')), false, 'a refused tag wrote a file')
  const w = cli('fr')
  assert.equal(w.status, 0, w.stderr)
  const record = readFileSync(join(dir, 'l10n', 'nls-sources', 'fr.json'), 'utf8')
  assert.deepEqual(Object.keys(JSON.parse(record)), ['b', 'a', 'c'])
  assert.match(record, /^\{\n {2}"b": "[0-9a-f]{16}",\n/)
  assert.ok(record.endsWith('}\n'))
  assert.equal(cli('--check').status, 0)
  // An English key added after the translation: never recorded.
  writeJson(join(dir, 'package.nls.json'), { b: 'Bee', a: 'Ay', c: 'Sea', d: 'Dee' })
  assert.match(cli('--check').stderr, /fr: d — no record of the English it was translated from/)
  // An English key removed: recorded, but gone.
  writeJson(join(dir, 'package.nls.json'), { b: 'Bee', a: 'Ay' })
  assert.match(cli('--check').stderr, /fr: c — recorded, but package\.nls\.json has no such key any more/)
  // A record left behind by a translation that was removed.
  writeJson(join(dir, 'package.nls.json'), { b: 'Bee', a: 'Ay', c: 'Sea' })
  writeJson(join(dir, 'l10n', 'nls-sources', 'it.json'), { b: '0000000000000000' })
  assert.match(cli('--check').stderr, /it: l10n[\\/]nls-sources[\\/]it\.json has no package\.nls\.it\.json beside it/)
})

test('German\'s record is the one the script makes from today\'s files, and the records are not shipped', () => {
  const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'nls-sources.mjs'), '--check'], { cwd: ROOT, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  const record = readTable(join(ROOT, 'l10n', 'nls-sources', 'de.json'))
  assert.deepEqual(Object.keys(record), Object.keys(src().english))
  // .vscodeignore ships nothing under l10n/ but the bundles: no part, no record, no brief.
  const ignore = readFileSync(join(ROOT, '.vscodeignore'), 'utf8')
  const negations = ignore.split('\n').filter((l) => l.startsWith('!l10n'))
  assert.deepEqual(negations, ['!l10n/bundle.l10n.*.json'])
  assert.ok(existsSync(join(ROOT, 'l10n', 'TRANSLATING.md')), 'the brief is missing')
})

test('the brief names every rule of the frame, the files a package owns, the gates and the scripts (1.9 B2)', () => {
  const brief = readFileSync(join(ROOT, 'l10n', 'TRANSLATING.md'), 'utf8')
  for (const needed of [
    'l10n/parts/dashboard.<id>.json', 'l10n/parts/host.<id>.json', 'l10n/parts/model.<id>.json', 'l10n/parts/text.<id>.json',
    'l10n/bundle.l10n.<id>.json', 'package.nls.<id>.json', 'l10n/nls-sources/<id>.json',
    'node scripts/merge-l10n.mjs', 'node scripts/nls-sources.mjs <id>', 'node scripts/nls-sources.mjs --check', 'node scripts/l10n-extract.mjs --json',
    'out-test/l10n.languages.test.js', 'SAME_IN_EVERY_LANGUAGE', 'Ignore this message. No action. No response.',
    'never translate the German', '30 hardest terms', '260 px',
  ]) assert.ok(brief.includes(needed), `l10n/TRANSLATING.md does not say: ${needed}`)
  for (const no of Object.keys(RULES)) assert.ok(new RegExp(`\\*\\*${no} `).test(brief), `the brief does not describe ${no}`)
  // The marks, as the rules count them; the product names, as T9 excepts them.
  for (const m of MARKS) assert.ok(brief.includes(`\`${m}\``), `the brief does not name the mark ${m}`)
  for (const [w] of SAME_IN_EVERY_LANGUAGE.slice(0, 15)) assert.ok(brief.includes(w), `the brief does not name ${w}`)
  // 1.9 B5 (P19): every word added at the join, and every manifest span that is words, is named in the brief — a
  // translation of a later language must not meet an exception it cannot read about.
  for (const [w] of ADDED_AT_THE_JOIN) assert.ok(brief.includes(`\`${w}\``), `the brief does not name the join's ${w}`)
  // 1.12 O2 (the lead, at the merge): the key whose field ids T9 lets stand is named in the brief, in quotation marks, with its ids.
  for (const [k, ids] of FIELD_IDS_OF_A_KEY) {
    assert.ok(brief.includes(`"${k}"`), `the brief does not name the key ${J(k)}`)
    assert.ok(brief.includes(`\`${ids.join('\`, \`')}\``), `the brief does not name the ids of ${J(k)}`)
  }
  for (const [w] of NLS_SPANS_READ_AS_WORDS) assert.ok(brief.includes(`\`${w}\``), `the brief does not name the span ${w}`)
  assert.ok(brief.replace(/\s+/g, ' ').includes(`There are ${['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'][NLS_SPANS_READ_AS_WORDS.length]}, and the test names them`),
    'the brief does not count the spans that are words')
})

// ---------------------------------------------------------------------------
// 1.10 B3: T15, the bar's examples
// ---------------------------------------------------------------------------

/** A language's own files from the repository, in a temporary directory of their own (T15's mutations). */
function realFiles(id: string): string {
  const dir = tempDir()
  const copy = (file: string): void => {
    if (!existsSync(join(ROOT, file))) return
    mkdirSync(join(dir, file, '..'), { recursive: true })
    cpSync(join(ROOT, file), join(dir, file))
  }
  for (const f of ['package.nls.json', `package.nls.${id}.json`, `l10n/bundle.l10n.${id}.json`, PENDING_FILE(id), 'l10n/rekey.json',
    ...PARTS.map((p) => `l10n/parts/${p}.${id}.json`)]) copy(f)
  return dir
}

/** Sets one manifest value of a copied language, and takes the key off its pending list (as its package would). */
function settle(dir: string, id: string, key: string, value: string): void {
  edit(dir, `package.nls.${id}.json`, (t) => { t[key] = value })
  const pending = join(dir, PENDING_FILE(id))
  if (existsSync(pending)) {
    const p = JSON.parse(readFileSync(pending, 'utf8')) as Pending
    delete p.nls[key]
    mkdirSync(join(pending, '..'), { recursive: true }) // the copy has no l10n/pending/ once the language's list is gone (P19's finding)
    writeFileSync(pending, `${JSON.stringify(p, null, 2)}\n`, 'utf8')
  }
}

test('T15: an apostrophe between two letters is part of the word, not a closing mark — “aujourd’hui” stays one example; a real closing mark still ends one', () => {
  assert.deepEqual(quotedExamples('Aujourd’hui — « Σ 3,1M · aujourd’hui »'), ['Σ 3,1M · aujourd’hui'])
  assert.deepEqual(quotedExamples("Oggi — “Σ 3,1M · dell'ora”"), ["Σ 3,1M · dell'ora"])
  assert.deepEqual(quotedExamples('‘Σ 3.1M · today’ and ‘x’'), ['Σ 3.1M · today', 'x'])
  assert.deepEqual(quotedExamples('“a” « b »'), ['a', 'b'])
})

test('T15: the fixture builds the English examples of package.nls.json word for word — the bar\'s reset word, the weekday beyond a day, the pace glyph, the period (1.10 B3)', () => {
  const english = src().english
  const all = Object.keys(BAR_EXAMPLE_KEYS).flatMap((k) => quotedExamples(english[k]))
  assert.deepEqual(all, [
    'CC 5h 25% · resets 2h14m', 'CC 5h 25% · resets at 06:00', '· resets at Mo 06:00', 'CC 5h 25% · resets at 06:00 (in 2h14m)',
    'CC 5h ██▁▁▁▁▁▁ 25% · resets 2h14m', 'CC 25%·2h14m | 69%·6d', 'TP 25% ▲',
    'Σ 3.1M · today', 'Σ 12.3M · 7d', 'Σ 48.9M · 30d', '06:00 AM', '06:00',
    // 1.12 D5 (pinned and changed: the budget key joined BAR_EXAMPLE_KEYS): the budget entry's own figure, no space.
    'budget 63%',
  ])
  assert.deepEqual(BAR_EXEMPT, [])
  // The German bar's words (§3 B3): „Reset in 2h14m", „Reset: 06:00", „heute" — T15 over the German files holds them.
  // 1.13 P6 (pinned and changed: „Reset um 06:00", „· Reset um Mo 06:00", „Reset um 06:00 (in 2h14m)" → the label form
  // „Reset: …" — §3 B5 rule 2, §7a Q18): the examples follow the bar.
  const de = readTable(join(ROOT, 'package.nls.de.json'))
  assert.deepEqual(Object.keys(BAR_EXAMPLE_KEYS).flatMap((k) => quotedExamples(de[k])), [
    'CC 5h 25% · Reset in 2h14m', 'CC 5h 25% · Reset: 06:00', '· Reset: Mo 06:00', 'CC 5h 25% · Reset: 06:00 (in 2h14m)',
    'CC 5h ██▁▁▁▁▁▁ 25% · Reset in 2h14m', 'CC 25%·2h14m | 69%·6d', 'TP 25% ▲',
    'Σ 3,1M · heute', 'Σ 12,3M · 7d', 'Σ 48,9M · 30d', '06:00 AM', '06:00',
    'Budget 63%',
  ])
  assert.deepEqual(barExampleProblems('de', 'package.nls.de.json', de, readTable(join(ROOT, 'l10n', 'bundle.l10n.de.json'))), [])
})

test('1.13 P5 (A4 rule 7): T15 in a right-to-left language — the bar there carries the code\'s isolates, a manifest example none (T16 a), and barSpaces takes them off: a pseudo-RTL manifest under ar that quotes what the Arabic bar prints passes, each example as the English quotes it', () => {
  const english = src().english
  const bundle = pseudoRtlBundle()
  /** Every text the bar builds for each key's variants, under one language's words, formats and direction. */
  const barOf = (id: 'en' | 'ar', words: Record<string, string>): Record<string, string[]> => {
    try {
      setBundle(words)
      setLocale(intlTag(languageEntry(id).locale, id))
      setLang(id)
      setDir(languageDir(id))
      return Object.fromEntries(Object.entries(BAR_EXAMPLE_KEYS).map(([k, variants]) => [k, variants.flatMap((v) => barTexts(v))]))
    } finally {
      pristine()
    }
  }
  const en = barOf('en', {})
  const ar = barOf('ar', bundle)
  // The Arabic bar carries the isolates — the comparison is not vacuous.
  assert.ok(Object.values(ar).flat().some((x) => BIDI_CONTROLS.test(x)), 'the pseudo-RTL bar carries no isolate')
  // The manifest: the English values, each example the Arabic bar's text at the English example's place, marks off.
  const nls: Record<string, string> = { ...english }
  for (const key of Object.keys(BAR_EXAMPLE_KEYS)) {
    let value = english[key]
    for (const ex of quotedExamples(english[key])) {
      const at = en[key].findIndex((x) => barSpaces(x) === ex)
      assert.ok(at >= 0, `${key}: ${ex}`)
      value = value.replace(ex, stripBidi(ar[key][at]).replace(/[\u00a0\u202f]/g, ' ').trim())
    }
    nls[key] = value
  }
  assert.deepEqual(barExampleProblems('ar', 'package.nls.ar.json', nls, bundle), [])
})

test('T15 catches an example the bar does not print — the English relative example without its "resets", cs\'s "Σ 3.1M" where the Czech bar prints 3,1M, an example dropped — and exempts a key on the pending list until the join (1.10 B3)', () => {
  // The English (§3 B3's mutation): the example as 1.9 wrote it, without the word the bar adds.
  const english = { ...src().english, 'config.resetFormat.enum.relative': 'Time left — “CC 5h 25% · 2h14m”' }
  assert.ok(barExampleProblems('en', 'package.nls.json', english, null)
    .some((p) => p.startsWith('en: package.nls.json: config.resetFormat.enum.relative quotes "CC 5h 25% · 2h14m", and the bar prints')))
  const dropped = { ...src().english, 'config.resetFormat.enum.absolute': 'Clock time, with the weekday beyond 24 h — “CC 5h 25% · resets at 06:00”' }
  assert.ok(barExampleProblems('en', 'package.nls.json', dropped, null)
    .some((p) => p.includes('config.resetFormat.enum.absolute quotes 1 example(s), the English 2')))
  // Czech (§3 B3's mutation): the English decimal point where the Czech bar writes a comma.
  const today = readTable(join(ROOT, 'l10n', 'bundle.l10n.cs.json'))['today'] ?? 'today'
  const key = 'config.summary.period.enum.today'
  const clean = realFiles('cs')
  settle(clean, 'cs', key, `Dnes — „Σ 3,1M · ${today}“`)
  const dir = realFiles('cs')
  settle(dir, 'cs', key, `Dnes — „Σ 3.1M · ${today}“`)
  caught('T15', dir, 'cs', clean, `${key} quotes "Σ 3.1M · ${today}"`)
  // A key on the pending list is exempt while PENDING_ALLOWED is true; at the join it is held like every other.
  const listed = realFiles('cs')
  settle(listed, 'cs', key, 'Dnes — „Σ 3,1M“')
  const pending = join(listed, PENDING_FILE('cs'))
  const p: Pending = existsSync(pending) ? JSON.parse(readFileSync(pending, 'utf8')) as Pending : { v: 1, applied: 0, bundle: {}, nls: {} }
  p.nls[key] = { state: 'review', why: 'the example now names the period' }
  mkdirSync(join(pending, '..'), { recursive: true }) // the copy has no l10n/pending/ once the language's list is gone (P19's finding)
  writeFileSync(pending, `${JSON.stringify(p, null, 2)}\n`, 'utf8')
  assert.equal(run('T15', listed, 'cs', true).some((x) => x.includes(key)), false)
  assert.ok(run('T15', listed, 'cs', false).some((x) => x.includes(`${key} quotes "Σ 3,1M"`)))
})

// ---------------------------------------------------------------------------
// 1.10 B1: the re-key ledger, the pending lists (T14), T9's × and ÷
// ---------------------------------------------------------------------------

const REKEY = join(ROOT, 'scripts', 'l10n-rekey.mjs')

/** An entry of l10n/rekey.json (scripts/l10n-rekey.mjs ENTRY_FIELDS). */
interface LedgerEntry { n: number; by: string; kind: string; part?: string; from?: string; old?: string; key?: string; carry?: boolean; why: string }
/** l10n/rekey-base.json: the tree the ledger starts from. */
interface RekeyBase { v: number; base: string; keys: Record<string, string[]>; nls: Record<string, string> }
/** What the ledger's test compares the replay with: the German parts' keys, the t() keys, the English manifest. */
interface Tree { parts: Record<Part, string[]>; keys: string[]; english: Record<string, string> }

const hash16 = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 16)

/**
 * The ledger's own test: the base's key sets, the entries replayed on them one by one (each where it can apply — a
 * reworded or removed key in its part, an added one not yet there), and the result against today's tree. So an English
 * change without its entry fails in the package that made it: a new t() key, a key gone, a key moved between parts, a
 * manifest key added or gone, a manifest value whose English changed.
 */
function ledgerProblems(base: RekeyBase, entries: readonly LedgerEntry[], today: Tree): string[] {
  const out: string[] = []
  const parts = {} as Record<Part, Set<string>>
  for (const p of PARTS) parts[p] = new Set()
  for (const [k, ps] of Object.entries(base.keys)) for (const p of ps) parts[p as Part]?.add(k)
  const nls = new Set(Object.keys(base.nls))
  const changed = new Set<string>()
  for (const e of entries) {
    const at = `l10n/rekey.json: entry ${e.n} (${e.kind})`
    const part = (PARTS as readonly string[]).includes(e.part ?? '') ? parts[e.part as Part] : null
    if (!e.kind.startsWith('nls-') && part === null) { out.push(`${at}: the part ${J(e.part)} does not exist`); continue }
    const put = (key: string): void => { if (part!.has(key)) out.push(`${at}: the ${e.part} part has ${J(key)} already`); else part!.add(key) }
    const take = (key: string): void => { if (!part!.has(key)) out.push(`${at}: the ${e.part} part has no ${J(key)}`); else part!.delete(key) }
    switch (e.kind) {
      case 'add': put(e.key!); break
      case 'reword': take(e.old!); put(e.key!); break
      case 'remove': take(e.old!); break
      case 'copy':
        if (!(PARTS as readonly string[]).includes(e.from ?? '') || !parts[e.from as Part].has(e.key!)) out.push(`${at}: the ${e.from} part has no ${J(e.key)} to copy`)
        put(e.key!)
        break
      case 'review': if (!part!.has(e.key!)) out.push(`${at}: the ${e.part} part has no ${J(e.key)} to review`); break
      case 'nls-add': if (nls.has(e.key!)) out.push(`${at}: the manifest has ${e.key} already`); else { nls.add(e.key!); changed.add(e.key!) } break
      case 'nls-reword': if (!nls.has(e.key!)) out.push(`${at}: the manifest has no ${e.key}`); else changed.add(e.key!); break
      case 'nls-remove': if (!nls.has(e.key!)) out.push(`${at}: the manifest has no ${e.key}`); else { nls.delete(e.key!); changed.delete(e.key!) } break
      default: out.push(`${at}: no such kind`)
    }
  }
  const union = new Set<string>()
  for (const p of PARTS) {
    const want = new Set(today.parts[p])
    for (const k of today.parts[p]) {
      if (!parts[p].has(k)) out.push(`l10n/parts/${p}.de.json has ${J(k)}, which neither the base (${base.base}) nor an entry of l10n/rekey.json puts there — append an add, reword or copy entry`)
    }
    for (const k of parts[p]) {
      union.add(k)
      if (!want.has(k)) out.push(`l10n/parts/${p}.de.json lacks ${J(k)}, which the ledger keeps there — append a remove or reword entry`)
    }
  }
  const keys = new Set(today.keys)
  for (const k of today.keys) if (!union.has(k)) out.push(`src/ has the t() key ${J(k)}, which no entry of l10n/rekey.json adds`)
  for (const k of union) if (!keys.has(k)) out.push(`the ledger keeps ${J(k)}, which src/ no longer has — append a remove or reword entry`)
  for (const [k, en] of Object.entries(today.english)) {
    if (!nls.has(k)) out.push(`package.nls.json has ${k}, which no nls-add entry of l10n/rekey.json adds`)
    else if (!changed.has(k) && base.nls[k] !== hash16(en)) out.push(`the English of ${k} changed since ${base.base}, and no nls-reword entry of l10n/rekey.json says so`)
  }
  for (const k of nls) if (!own(today.english, k)) out.push(`package.nls.json lacks ${k}, which no nls-remove entry of l10n/rekey.json takes out`)
  return out
}

test('the ledger explains every English change since its base: rekey-base.json with the entries of l10n/rekey.json replayed is today\'s German parts, t() keys and manifest (1.10 B1)', () => {
  const base = JSON.parse(readFileSync(join(ROOT, 'l10n', 'rekey-base.json'), 'utf8')) as RekeyBase
  const ledger = JSON.parse(readFileSync(join(ROOT, 'l10n', 'rekey.json'), 'utf8')) as { v: number; base: string; entries: LedgerEntry[] }
  assert.deepEqual(Object.keys(ledger), ['v', 'base', 'entries'])
  assert.deepEqual([ledger.v, base.v], [1, 1])
  assert.equal(base.base, ledger.base, 'the base file and the ledger name two commits')
  assert.match(base.base, /^[0-9a-f]{7,40}$/)
  // The base is a tree: every t() key with the German parts it stood in, every manifest key with its English's hash.
  for (const [k, ps] of Object.entries(base.keys)) {
    assert.ok(ps.length > 0 && ps.every((p) => (PARTS as readonly string[]).includes(p)) && new Set(ps).size === ps.length, `${J(k)}: ${J(ps)}`)
  }
  for (const [k, h] of Object.entries(base.nls)) assert.match(h, /^[0-9a-f]{16}$/, k)
  ledger.entries.forEach((e, i) => assert.equal(e.n, i + 1, `entry ${i + 1} has n ${e.n}`))
  const s = src()
  const problems = ledgerProblems(base, ledger.entries, { parts: s.germanParts, keys: s.keys, english: s.english })
  assert.deepEqual(problems, [], `\n${problems.slice(0, 40).join('\n')}`)
  // The gate itself: every entry well-formed, and applied to every language.
  const r = spawnSync(process.execPath, [REKEY, '--check'], { cwd: ROOT, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
})

test('the ledger\'s test fails an English change without its entry — a new t() key, a key reworded, a key leaving one part, a manifest key added, a manifest value changed — and passes it with the entry (1.10 B1)', () => {
  const base: RekeyBase = {
    v: 1, base: 'abc1234',
    keys: { 'Alpha': ['model'], 'Beta {0}': ['dashboard', 'text'], 'Gamma': ['host'] },
    nls: { a: hash16('Ay'), b: hash16('Bee') },
  }
  const tree = (over: Partial<Record<Part, string[]>>, english: Record<string, string> = { a: 'Ay', b: 'Bee' }): Tree => {
    const parts = { dashboard: ['Beta {0}'], host: ['Gamma'], model: ['Alpha'], text: ['Beta {0}'], ...over } as Record<Part, string[]>
    return { parts, keys: [...new Set(PARTS.flatMap((p) => parts[p]))], english }
  }
  const entry = (n: number, e: Omit<LedgerEntry, 'n' | 'by' | 'why'>): LedgerEntry => ({ n, by: 'P1', why: 'a test', ...e })
  assert.deepEqual(ledgerProblems(base, [], tree({})), [])
  // A new t() key: named until an add entry puts it into its part.
  const added = tree({ model: ['Alpha', 'Delta'] })
  const noEntry = ledgerProblems(base, [], added)
  assert.ok(noEntry.some((p) => p.includes('l10n/parts/model.de.json has "Delta"')) && noEntry.some((p) => p.includes('src/ has the t() key "Delta"')), noEntry.join('\n'))
  assert.deepEqual(ledgerProblems(base, [entry(1, { kind: 'add', part: 'model', key: 'Delta' })], added), [])
  // A key reworded: the new one unexplained, the old one kept.
  const reworded = tree({ model: ['Alpha now'] })
  assert.ok(ledgerProblems(base, [], reworded).some((p) => p.includes('lacks "Alpha"')))
  assert.deepEqual(ledgerProblems(base, [entry(1, { kind: 'reword', part: 'model', old: 'Alpha', key: 'Alpha now', carry: true })], reworded), [])
  // A key that leaves one part and stays in another (1.10 D2's shape): src/ still has it, the part does not.
  const moved = tree({ dashboard: [] })
  assert.ok(ledgerProblems(base, [], moved).some((p) => p.includes('l10n/parts/dashboard.de.json lacks "Beta {0}"')))
  assert.deepEqual(ledgerProblems(base, [entry(1, { kind: 'remove', part: 'dashboard', old: 'Beta {0}' })], moved), [])
  // A copy into a second part, and a review, apply where the key is.
  const copied = tree({ model: ['Alpha', 'Gamma'] })
  assert.deepEqual(ledgerProblems(base, [entry(1, { kind: 'copy', from: 'host', part: 'model', key: 'Gamma' }), entry(2, { kind: 'review', part: 'host', key: 'Gamma' })], copied), [])
  assert.ok(ledgerProblems(base, [entry(1, { kind: 'copy', from: 'text', part: 'model', key: 'Gamma' })], copied).some((p) => p.includes('the text part has no "Gamma" to copy')))
  // The manifest: a key added, a value changed.
  const nlsAdded = tree({}, { a: 'Ay', c: 'Sea', b: 'Bee' })
  assert.ok(ledgerProblems(base, [], nlsAdded).some((p) => p.includes('package.nls.json has c, which no nls-add entry')))
  assert.deepEqual(ledgerProblems(base, [entry(1, { kind: 'nls-add', key: 'c' })], nlsAdded), [])
  const nlsChanged = tree({}, { a: 'Ay, now', b: 'Bee' })
  assert.ok(ledgerProblems(base, [], nlsChanged).some((p) => p.includes('the English of a changed since abc1234')))
  assert.deepEqual(ledgerProblems(base, [entry(1, { kind: 'nls-reword', key: 'a' })], nlsChanged), [])
  const nlsGone = tree({}, { b: 'Bee' })
  assert.ok(ledgerProblems(base, [], nlsGone).some((p) => p.includes('package.nls.json lacks a')))
  assert.deepEqual(ledgerProblems(base, [entry(1, { kind: 'nls-remove', key: 'a' })], nlsGone), [])
  // An entry that cannot apply is named itself: a reworded key its part does not have.
  assert.ok(ledgerProblems(base, [entry(1, { kind: 'reword', part: 'host', old: 'Alpha', key: 'Alpha now', carry: false })], reworded)
    .some((p) => p.includes('l10n/rekey.json: entry 1 (reword): the host part has no "Alpha"')))
})

/**
 * Makes a fixture directory a tree the re-key script runs in, as `--start` leaves one: the registry (package.json's
 * language enum), the German parts (the script names the parts by them), a ledger with `entries`, its base, and the
 * language's pending list at cursor 0.
 */
function rekeyTree(dir: string, id: string, entries: LedgerEntry[]): void {
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ contributes: { configuration: [{ properties: { 'tokenPace.language': { enum: ['auto', ...LANGUAGE_IDS] } } }] } }))
  for (const part of PARTS) cpSync(join(ROOT, 'l10n', 'parts', `${part}.de.json`), join(dir, 'l10n', 'parts', `${part}.de.json`))
  writeFileSync(join(dir, 'l10n', 'rekey.json'), `${JSON.stringify({ v: 1, base: 'abc1234', entries }, null, 2)}\n`)
  writeFileSync(join(dir, 'l10n', 'rekey-base.json'), `${JSON.stringify({ v: 1, base: 'abc1234', keys: {}, nls: {} }, null, 2)}\n`)
  mkdirSync(join(dir, 'l10n', 'pending'), { recursive: true })
  writeFileSync(join(dir, PENDING_FILE(id)), `${JSON.stringify({ v: 1, applied: 0, bundle: {}, nls: {} }, null, 2)}\n`)
}

/** Every file under a directory, path → bytes: what "a second run changes no byte" compares. */
function snapshot(dir: string, at = ''): Record<string, string> {
  const out: Record<string, string> = {}
  for (const e of readdirSync(join(dir, at), { withFileTypes: true })) {
    const rel = at ? `${at}/${e.name}` : e.name
    if (e.isDirectory()) Object.assign(out, snapshot(dir, rel))
    else out[rel] = readFileSync(join(dir, rel), 'utf8')
  }
  return out
}

test('the re-key script over a whole language: a key added, a key reworded with its translation carried, a key removed, a manifest key added and one reworded — pending, T1–T14 green while PENDING_ALLOWED, and at the join each rule names what is pending (1.10 B1)', () => {
  const s = src()
  const partsOf = (k: string): Part[] => PARTS.filter((p) => s.germanParts[p].includes(k))
  const dir = fixture('german', 'fr')
  const added = 'Refresh'
  const carried = 'Not enough data for a summary yet.'
  const old = 'Not enough data for a summary so far.'
  const removed = 'A key src/ no longer has'
  const reworded = 'config.dashboard.sections.description'
  assert.ok(partsOf(added).length > 0 && partsOf(carried).length > 0 && s.english[reworded].split('\n\n').length > 1)
  // The language as it was before the English changed: the added key not there yet, the carried one under its old
  // English, a key the English has dropped since; `description` not in the manifest yet, and the reworded value a
  // translation of the English before its last paragraph.
  const carriedValue = readTable(join(dir, 'l10n', 'bundle.l10n.fr.json'))[carried]
  editKey(dir, 'fr', added, () => undefined)
  editKey(dir, 'fr', carried, () => undefined)
  for (const p of partsOf(carried)) edit(dir, `l10n/parts/${p}.fr.json`, (t) => { t[old] = carriedValue })
  edit(dir, 'l10n/parts/model.fr.json', (t) => { t[removed] = 'Une clé que src/ n’a plus' })
  edit(dir, 'package.nls.fr.json', (t) => { delete t.description; t[reworded] = t[reworded].split('\n\n').slice(0, -1).join('\n\n') })
  edit(dir, 'l10n/nls-sources/fr.json', (t) => { delete t.description; t[reworded] = '0000000000000000' })
  const entries = [
    ...partsOf(added).map((part) => ({ kind: 'add', part, key: added, why: 'a new button' })),
    ...partsOf(carried).map((part) => ({ kind: 'reword', part, old, key: carried, carry: true, why: 'a clearer word' })),
    { kind: 'remove', part: 'model', old: removed, why: 'no call site any more' },
    { kind: 'nls-add', key: 'description', why: 'a new manifest string' },
    { kind: 'nls-reword', key: reworded, why: 'a paragraph added' },
  ].map((e, i): LedgerEntry => ({ n: i + 1, by: 'P1', ...e }))
  rekeyTree(dir, 'fr', entries)
  const r = spawnSync(process.execPath, [REKEY], { cwd: dir, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)

  // While PENDING_ALLOWED, every rule holds: the list is what is left to do (a key the script failed to take out, T1
  // names: "… is no key of src/ (any more)"). 1.10 B3: T15 aside — it reads the bar under the id's own locale, and the
  // German under fr quotes “Mo 06:00” where a French bar prints “lun. 06:00” (the synthetic languages' test says so).
  for (const no of Object.keys(RULES).filter((x) => x !== 'T15')) {
    const problems = run(no, dir, 'fr', true)
    assert.deepEqual(problems, [], `${no} with the pending list:\n${problems.join('\n')}`)
  }
  // The list says what is left, the files say what the ledger did.
  const pending = JSON.parse(readFileSync(join(dir, PENDING_FILE('fr')), 'utf8')) as Pending
  assert.equal(pending.applied, entries.length)
  assert.deepEqual(pending.bundle, {
    [added]: { parts: partsOf(added), state: 'translate', why: 'a new button' },
    [carried]: { parts: partsOf(carried), state: 'review', why: 'a clearer word' },
  })
  assert.deepEqual(pending.nls, { description: { state: 'translate', why: 'a new manifest string' }, [reworded]: { state: 'review', why: 'a paragraph added' } })
  const fr = loadLang(dir, 'fr')
  assert.equal(fr.bundle![carried], carriedValue, 'the carried translation did not move to the new key')
  assert.deepEqual([own(fr.bundle!, old), own(fr.bundle!, added), own(fr.bundle!, removed), own(fr.parts.model!, removed)], [false, false, false, false])
  assert.deepEqual(Object.keys(fr.nls!), Object.keys(s.english), 'the added manifest key is not at the English file\'s position')
  assert.equal(fr.nls!.description, s.english.description)
  assert.equal(own(readTable(join(dir, 'l10n', 'nls-sources', 'fr.json')), 'description'), false, 'the added key was recorded as translated')

  // At the join, each rule names the key it holds.
  const strict = (no: string, ...needles: string[]): void => {
    const problems = run(no, dir, 'fr', false)
    for (const needle of needles) assert.ok(problems.some((p) => p.includes(needle)), `${no} at the join does not name ${J(needle)}:\n${problems.join('\n')}`)
  }
  strict('T1', `no translation of ${J(added)}`)
  strict('T2', `no translation of ${J(added)}`)
  strict('T5', `${reworded} — the paragraphs differ`)
  strict('T9', 'package.nls.fr.json: description is still the English text')
  strict('T12', 'fr: description — no record of the English it was translated from', `fr: ${reworded} — the English changed since its translation`)
  strict('T14', 'l10n/pending/fr.json is left')

  // Idempotent: a second run changes no byte.
  const before = snapshot(dir)
  const again = spawnSync(process.execPath, [REKEY], { cwd: dir, encoding: 'utf8' })
  assert.equal(again.status, 0, again.stderr)
  assert.deepEqual(snapshot(dir), before)
  assert.equal(spawnSync(process.execPath, [REKEY, '--check'], { cwd: dir, encoding: 'utf8' }).status, 0)
})

test('T14 catches a pending list for German, a cursor behind the ledger, a key src/ does not have, a part the German lacks, a review with nothing to review, a manifest key gone — and at the join any list at all (1.10 B1)', () => {
  // The build branch's rules (the lists read) whatever PENDING_ALLOWED says now; the join's last.
  const clean = fixture('german', 'fr')
  rekeyTree(clean, 'fr', [])
  assert.deepEqual(run('T14', clean, 'fr', true), [])
  const list = (dir: string, change: (p: Pending) => void): void => {
    const file = join(dir, PENDING_FILE('fr'))
    const p = JSON.parse(readFileSync(file, 'utf8')) as Pending
    change(p)
    writeFileSync(file, `${JSON.stringify(p, null, 2)}\n`)
  }
  // An entry the script has not applied yet.
  const behind = fixture('german', 'fr')
  rekeyTree(behind, 'fr', [{ n: 1, by: 'P1', kind: 'add', part: 'dashboard', key: 'Refresh', why: 'x' }])
  caughtAs(true, 'T14', behind, 'fr', clean, 'has 0 of the ledger\'s 1 entries applied')
  // Keys the list may not name.
  const orphan = fixture('german', 'fr')
  rekeyTree(orphan, 'fr', [])
  list(orphan, (p) => {
    p.bundle['A key no source has'] = { parts: ['model'], state: 'translate', why: 'x' }
    p.bundle.Refresh = { parts: ['model'], state: 'translate', why: 'x' }
    p.nls['config.gone'] = { state: 'translate', why: 'x' }
  })
  caughtAs(true, 'T14', orphan, 'fr', clean, '"A key no source has" is no key of src/', '"Refresh" is listed for the model part, and l10n/parts/model.de.json does not have it',
    'config.gone is no key of package.nls.json')
  // A review with no value to review.
  const review = fixture('german', 'fr')
  rekeyTree(review, 'fr', [])
  editKey(review, 'fr', 'Mon', () => undefined)
  list(review, (p) => { p.bundle.Mon = { parts: ['model'], state: 'review', why: 'x' } })
  caughtAs(true, 'T14', review, 'fr', clean, '"Mon" is listed for review, and l10n/parts/model.fr.json has no value to review')
  // A list that is no JSON object.
  const broken = fixture('german', 'fr')
  rekeyTree(broken, 'fr', [])
  writeFileSync(join(broken, PENDING_FILE('fr')), '[1, 2]')
  caughtAs(true, 'T14', broken, 'fr', clean, 'l10n/pending/fr.json is not a JSON object')
  // German: never pending.
  const german = fixture('german', 'fr')
  rekeyTree(german, 'fr', [])
  writeFileSync(join(german, PENDING_FILE('de')), `${JSON.stringify({ v: 1, applied: 0, bundle: {}, nls: {} })}\n`)
  assert.ok(run('T14', german, 'de', true).some((p) => p.startsWith('de: l10n/pending/de.json exists')))
  // At the join (P20: PENDING_ALLOWED = false) an empty list is one too many.
  assert.ok(run('T14', clean, 'fr', false).some((p) => p.includes('fr: l10n/pending/fr.json is left')))
})

test('T9: a × or ÷ between two Latin words ends the run in a language of another script — zh-tw may write `scope × period × unit`, never `scope period unit` (1.10 B1, forLead 3, §7a Q19)', () => {
  const key = 'config.budgets.description'
  assert.ok(src().english[key].includes('one per scope × period × unit'), 'the English no longer names scope × period × unit')
  const clean = fixture('pseudo', 'zh-tw')
  const words = (dir: string, text: string): void => edit(dir, 'package.nls.zh-tw.json', (t) => {
    assert.ok(t[key].includes('語 × 語 × 語'), t[key])
    t[key] = t[key].replace('語 × 語 × 語', text)
  })
  for (const mark of ['×', '÷']) {
    const dir = fixture('pseudo', 'zh-tw')
    words(dir, `scope ${mark} period ${mark} unit`)
    assert.deepEqual(run('T9', dir, 'zh-tw'), [], `T9 fails \`scope ${mark} period ${mark} unit\``)
  }
  // No other mark ends a run, and a space least of all.
  for (const text of ['scope period unit', 'scope, period, unit', 'scope / period / unit', 'scope · period · unit']) {
    const dir = fixture('pseudo', 'zh-tw')
    words(dir, text)
    caught('T9', dir, 'zh-tw', clean, key, 'three Latin words in a row: "scope period unit"')
  }
})

test('the brief\'s 1.10 section: the pending list, --print, translate and review, the manifest keys and their record, the file deleted, the gates, and the notes the 1.10 keys need (1.10 B1)', () => {
  const brief = readFileSync(join(ROOT, 'l10n', 'TRANSLATING.md'), 'utf8')
  const flat = brief.replace(/\s+/g, ' ')
  for (const needed of [
    '## Working through your pending list (1.10)', '`l10n/pending/<id>.json`', 'node scripts/l10n-rekey.mjs --print <id>',
    '`translate`', '`review`', 'node scripts/nls-sources.mjs <id>', 'node scripts/nls-sources.mjs --check --strict <id>',
    'node scripts/l10n-rekey.mjs --check', 'test ! -e l10n/pending/<id>.json', 'out-test/prompts.test.js', 'PENDING_ALLOWED',
    // The notes of §3 B1 "Brief".
    '`{0} :`', 'U+00A0', '`{0}：`', '`（）`', '`、`', '`25%`', '`{0} ~ends at {1}%`', '*Records*', '*Agent entries*', 'run record',
    'press to cancel', '`×` between Latin words',
  ]) assert.ok(flat.includes(needed), `l10n/TRANSLATING.md does not say: ${needed}`)
  // The pending list is among the files a language package owns, and the brief says the English is frozen for it.
  assert.ok(flat.includes('| `l10n/pending/<id>.json` |'), 'the files table has no row for the pending list')
  assert.ok(flat.includes('the English is frozen while the languages are translated'))
})

// ---------------------------------------------------------------------------
// 1.10 B1: the freshness script and the pending lists
// ---------------------------------------------------------------------------

test('nls-sources --check calls a key on the pending list pending, not stale, and counts it; --strict — for every language or the ones named — counts it as a problem (1.10 B1)', () => {
  const dir = tempDir()
  const script = join(ROOT, 'scripts', 'nls-sources.mjs')
  const cli = (...args: string[]): { status: number | null; stdout: string; stderr: string } => {
    const r = spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: 'utf8' })
    return { status: r.status, stdout: r.stdout, stderr: r.stderr }
  }
  writeJson(join(dir, 'package.nls.json'), { b: 'Bee', a: 'Ay', c: 'Sea' })
  writeJson(join(dir, 'package.nls.fr.json'), { b: 'Abeille', a: 'A', c: 'Mer' })
  writeJson(join(dir, 'package.nls.ja.json'), { b: '蜂', a: 'エー', c: '海' })
  assert.equal(cli('fr', 'ja').status, 0)
  // The English changes — `a` reworded, `d` added. Japanese is translated and recorded again; French has both on its
  // list, as scripts/l10n-rekey.mjs leaves them (the added key with the English value).
  writeJson(join(dir, 'package.nls.json'), { b: 'Bee', a: 'Ay, now', d: 'Dee', c: 'Sea' })
  writeJson(join(dir, 'package.nls.fr.json'), { b: 'Abeille', a: 'A', d: 'Dee', c: 'Mer' })
  writeJson(join(dir, 'package.nls.ja.json'), { b: '蜂', a: 'エー、今', d: 'ディー', c: '海' })
  assert.equal(cli('ja').status, 0)
  mkdirSync(join(dir, 'l10n', 'pending'), { recursive: true })
  const listed = (nls: Record<string, { state: string; why: string }>): void =>
    writeFileSync(join(dir, 'l10n', 'pending', 'fr.json'), `${JSON.stringify({ v: 1, applied: 2, bundle: {}, nls }, null, 2)}\n`)
  listed({ a: { state: 'review', why: 'reworded' }, d: { state: 'translate', why: 'added' } })
  const tolerant = cli('--check')
  assert.equal(tolerant.status, 0, tolerant.stderr)
  assert.match(tolerant.stdout, /nls-sources: fr: 2 key\(s\) pending in l10n\/pending\/fr\.json/)
  assert.match(tolerant.stdout, /nls-sources: every record is fresh \(2 language\(s\); 2 key\(s\) pending in 1\)/)
  const strict = cli('--check', '--strict')
  assert.equal(strict.status, 1)
  assert.match(strict.stderr, /fr: a — the English changed since its translation \(pending in l10n\/pending\/fr\.json; --strict allows none\)/)
  assert.match(strict.stderr, /fr: d — no record of the English it was translated from \(pending in l10n\/pending\/fr\.json/)
  // A language's own gate holds that language to every key, and the others as the build branch allows.
  assert.equal(cli('--check', '--strict', 'fr').status, 1)
  assert.equal(cli('--check', '--strict', 'ja').status, 0)
  assert.equal(cli('--strict', 'ja').status, 0, '--strict is a --check')
  assert.equal(cli('--check', 'fr').status, 1, 'a language is named only with --strict')
  assert.match(cli('--check', '--strict', 'xx').stderr, /xx: no package\.nls\.xx\.json/)
  // A stale key the list does not name is a problem, strict or not.
  listed({ d: { state: 'translate', why: 'added' } })
  const unlisted = cli('--check')
  assert.equal(unlisted.status, 1)
  assert.match(unlisted.stderr, /^nls-sources: fr: a — the English changed since its translation$/m)
  // Translated, recorded, the list deleted: fresh, strict or not.
  writeJson(join(dir, 'package.nls.fr.json'), { b: 'Abeille', a: 'A, maintenant', d: 'Dé', c: 'Mer' })
  assert.equal(cli('fr').status, 0)
  rmSync(join(dir, 'l10n', 'pending', 'fr.json'))
  const done = cli('--check', '--strict')
  assert.equal(done.status, 0, done.stderr)
  assert.match(done.stdout, /every record is fresh \(2 language\(s\)\)$/m)
})

// ---------------------------------------------------------------------------
// 1.11 A3: the frame learns the twelve new languages — before a single one is written
// ---------------------------------------------------------------------------

/** The thirteen languages on disk when 1.11 began (German and the twelve of 1.10): the ones whose verdicts must not change. */
const LANGUAGES_OF_1_10 = ['de', 'fr', 'es', 'pt-br', 'it', 'ja', 'ko', 'zh-cn', 'zh-tw', 'ru', 'tr', 'pl', 'cs'] as const
/** 1.11 §2.1: the twelve new languages' native names, in the collect row's order — the script each is written in. */
const NEW_IN_1_11: ReadonlyArray<readonly [string, string]> = [
  ['nl', 'Nederlands'], ['uk', 'Українська'], ['sv', 'Svenska'], ['nb', 'Norsk'], ['da', 'Dansk'], ['fi', 'Suomi'],
  ['hi', 'हिन्दी'], ['id', 'Bahasa Indonesia'], ['vi', 'Tiếng Việt'], ['el', 'Ελληνικά'], ['hu', 'Magyar'], ['ro', 'Română'],
]
/** Whether a native name is written in Latin letters: every letter of it one LATIN_WORD matches. */
const latinName = (native: string): boolean => (native.match(/[\p{L}\p{M}]+/gu) ?? []).every((w) => LATIN_WORD.test(w))

test('T9: NON_LATIN is the languages whose native name is not in Latin letters — the registry\'s, the twelve of 1.11 (Ukrainian, Greek, Hindi join; Vietnamese stays Latin: LATIN_WORD takes both words of "Tiếng Việt") and the three of 1.13 (Arabic, Hebrew, Persian) (1.11 A3 rule 1; 1.13 A4 rule 2)', () => {
  assert.deepEqual(['Tiếng', 'Việt'].map((w) => LATIN_WORD.test(w)), [true, true])
  // 1.13 P1 (pinned and changed: the registry and NEW_IN_1_11): NEW_IN_1_13 beside them until P2 adds the entries — where
  // the registry has one of the three, its native name is NEW_IN_1_13's, code point for code point.
  const planned = [...NEW_IN_1_11, ...NEW_IN_1_13]
  for (const [id, native] of NEW_IN_1_13) if (isLanguageId(id)) assert.equal(languageEntry(id).native, native, `${id}: the registry's native name`)
  const all = new Map<string, string>([...LANGUAGES.map((e): [string, string] => [e.id, e.native]), ...planned])
  assert.equal(all.size, LANGUAGES.length + planned.filter(([id]) => !isLanguageId(id)).length, 'a new id collides with another')
  for (const [id, native] of all) {
    if (id === 'en') continue
    assert.equal(NON_LATIN.has(id), !latinName(native), `${id} (${native}): ${NON_LATIN.has(id) ? 'in' : 'not in'} NON_LATIN`)
  }
  assert.deepEqual([...NON_LATIN].filter((id) => !all.has(id)), [], 'NON_LATIN names a language nobody plans')
  for (const id of ['uk', 'el', 'hi', 'ar', 'he', 'fa']) assert.ok(NON_LATIN.has(id), id)
})

test('T9 catches three Latin words in a row in the Devanagari fixture under hi — and a Hindi value written in Devanagari passes (1.11 A3 rules 1, 10)', () => {
  const clean = fixture('deva', 'hi')
  const key = keyWhere((k) => k === 'Not enough data for a summary yet.')
  const dir = fixture('deva', 'hi')
  editKey(dir, 'hi', key, () => `${DEVA_WORD}: not enough data yet`)
  caught('T9', dir, 'hi', clean, J(key), 'three Latin words in a row: "not enough data"')
  // Two Latin words and a code span are fine, as in every language of another script.
  const two = fixture('deva', 'hi')
  editKey(two, 'hi', key, () => `${DEVA_WORD} Claude Code ${DEVA_WORD} \`tokenPace.x\` data yet`)
  assert.deepEqual(run('T9', two, 'hi'), [])
})

test('T13 counts grapheme clusters: शुक्र is two, not five — the Devanagari fixture passes, a weekday word of five clusters fails (1.11 A3 rules 2, 10)', () => {
  assert.deepEqual([graphemes(DEVA_WORD), [...DEVA_WORD].length], [2, 5])
  assert.deepEqual(['मंगलवार', 'tirs.', 'Thứ 2', 'ti.', 'T2', 'Sze'].map(graphemes), [5, 5, 5, 3, 2, 3])
  const clean = fixture('deva', 'hi')
  assert.deepEqual(run('T13', clean, 'hi'), [], 'T13 fails a weekday word of two clusters and five code points')
  const dir = fixture('deva', 'hi')
  editKey(dir, 'hi', 'Mon', () => 'मंगलवार')
  caught('T13', dir, 'hi', clean, '"Mon" is "मंगलवार", 5 characters')
})

test('T13\'s two counts agree on the thirteen languages of 1.10: every weekday word of their bundles has as many grapheme clusters as code points, so no verdict changed (1.11 A3 rule 2)', () => {
  for (const id of LANGUAGES_OF_1_10) {
    const file = join(ROOT, 'l10n', `bundle.l10n.${id}.json`)
    assert.ok(existsSync(file), `${id}: no bundle`)
    const words = installed(readTable(file), () => weekdayWords())
    assert.equal(words.length, 7, id)
    for (const w of words) assert.equal(graphemes(w), [...w].length, `${id}: ${J(w)}`)
  }
})

test('T11/T15: ” opens a quotation — Swedish and Finnish ”…” and »…» quote an example and hold a {n}; the files on disk quote the same examples and hold the same {n} as with 1.10\'s marks (1.11 A3 rule 3)', () => {
  assert.deepEqual(quotedExamples('”CC 5h 25% · x” och »y»'), ['CC 5h 25% · x', 'y'])
  // With 1.10's openers the Swedish ”…” was no quotation at all (»…» was one already).
  assert.deepEqual(quotedExamples('”CC 5h 25% · x” och »y»', OPEN_QUOTES_1_10), ['y'])
  assert.equal(quoted('Kör ”{0}”', '{0}', OPEN_QUOTES_1_10), false)
  for (const [text, ph] of [['Kör ”{0}”', '{0}'], ['Kör »{0}»', '{0}'], ['Aja ”{1}”', '{1}'], ['Kør »{0}«', '{0}'], ['Kjør «{0}»', '{0}'], ['Rulați „{0}”', '{0}']] as const) {
    assert.ok(quoted(text, ph), `${text}: the {n} is not read as quoted`)
  }
  assert.equal(quoted('Kör {0}', '{0}'), false)
  // The files on disk: the English, German and the twelve 1.10 languages quote exactly what they quoted before.
  const manifests = [{ id: 'en', file: 'package.nls.json' }, ...LANGUAGES_OF_1_10.map((id) => ({ id, file: `package.nls.${id}.json` }))]
  let examples = 0
  for (const { file } of manifests) {
    for (const [k, v] of Object.entries(readTable(join(ROOT, file)))) {
      const now = quotedExamples(v)
      assert.deepEqual(now, quotedExamples(v, OPEN_QUOTES_1_10), `${file}: ${k}`)
      examples += now.length
    }
  }
  assert.ok(examples >= 14 * 12, `only ${examples} examples in the manifests`)
  let held = 0
  for (const id of LANGUAGES_OF_1_10) {
    for (const [k, v] of Object.entries(readTable(join(ROOT, 'l10n', `bundle.l10n.${id}.json`)))) {
      for (const ph of new Set(placeholders(k))) {
        assert.equal(quoted(v, ph), quoted(v, ph, OPEN_QUOTES_1_10), `${id}: ${J(k)} ${ph}`)
        assert.equal(quoted(k, ph), quoted(k, ph, OPEN_QUOTES_1_10), `the English ${J(k)} ${ph}`)
        if (quoted(k, ph)) held++
      }
    }
  }
  assert.ok(held > 0, 'no quoted {n} in any key')
})

test('T4 counts the marks of the NFC form and names the Greek ano teleia — NFC makes U+0387 the separator · (1.11 A3 rule 6)', () => {
  assert.equal(ANO_TELEIA.normalize('NFC'), '·')
  const clean = fixture('pseudo', 'el')
  // An ano teleia where the key has no separator: one · too many once normalised, and the mark named.
  const extra = fixture('pseudo', 'el')
  editKey(extra, 'el', 'Refresh', (v) => `${v}${ANO_TELEIA} 語`)
  caught('T4', extra, 'el', clean, '"Refresh" has 1 × ·, its key 0', '"Refresh" writes the Greek ano teleia (U+0387)')
  // An ano teleia for the key's own separator: the count holds after NFC, the mark is still named.
  const key = keyWhere((k) => count(k, '·') === 1)
  const swapped = fixture('pseudo', 'el')
  editKey(swapped, 'el', key, (v) => v.replace('·', ANO_TELEIA))
  const problems = run('T4', swapped, 'el')
  assert.deepEqual(problems, [`el: l10n/bundle.l10n.el.json: ${J(key)} writes the Greek ano teleia (U+0387), which NFC makes the separator · — write a comma or a full stop`])
  // In the manifest too, where · is not a counted mark.
  const nls = fixture('pseudo', 'el')
  edit(nls, 'package.nls.el.json', (t) => { t.description = `${t.description}${ANO_TELEIA}` })
  caught('T4', nls, 'el', clean, 'package.nls.el.json: description writes the Greek ano teleia')
})

test('T10 lets a language name the ledger just added be absent while its list names it `translate` — never at the join, never unlisted (1.11 A3 rule 11 a)', () => {
  // 1.11 P2: Dutch is a name of the registry now, and German has it — the fixture drops it, as a 1.10 language lacks it.
  const names = src().names.some((n) => n.english === 'Dutch') ? src().names : [...src().names, { id: 'nl', english: 'Dutch' }]
  const t10 = (dir: string, id: string, allowed: boolean): string[] => RULES.T10.rule({ ...src(), names }, loadLang(dir, id, allowed))
  const dir = fixture('german', 'fr')
  editKey(dir, 'fr', 'Dutch', () => undefined)
  assert.deepEqual(t10(dir, 'fr', true), ['fr: l10n/bundle.l10n.fr.json: the language name "Dutch" is not translated'], 'an unlisted name passed')
  mkdirSync(join(dir, 'l10n', 'pending'), { recursive: true })
  writeFileSync(join(dir, PENDING_FILE('fr')), `${JSON.stringify({ v: 1, applied: 1, bundle: { Dutch: { parts: ['model'], state: 'translate', why: 'a new language' } }, nls: {} }, null, 2)}\n`)
  assert.deepEqual(t10(dir, 'fr', true), [])
  assert.deepEqual(t10(dir, 'fr', false), ['fr: l10n/bundle.l10n.fr.json: the language name "Dutch" is not translated'])
  // Listed for review, the name must be there, translated.
  writeFileSync(join(dir, PENDING_FILE('fr')), `${JSON.stringify({ v: 1, applied: 1, bundle: { Dutch: { parts: ['model'], state: 'review', why: 'a new language' } }, nls: {} }, null, 2)}\n`)
  assert.deepEqual(t10(dir, 'fr', true), ['fr: l10n/bundle.l10n.fr.json: the language name "Dutch" is not translated'])
})

test('T10 takes a name equal to the English only by LANGUAGE_NAME_AS_ENGLISH — German\'s Hindi passes by its entry, a German Dutch or a Czech Hindi fails (1.11 A3 rule 11 b)', () => {
  // 1.11 L1 (pinned and changed: [['de', 'Hindi']]): the Latin-script languages of tier 2 write Hindi as the English does —
  // the lead's entries at L1's merge, each with its dictionary; a new entry is a deliberate change of this line.
  assert.deepEqual(LANGUAGE_NAME_AS_ENGLISH.map(([id, name]) => [id, name]),
    [['de', 'Hindi'], ['nl', 'Hindi'], ['da', 'Hindi'], ['sv', 'Hindi'], ['nb', 'Hindi'], ['fi', 'Hindi'], ['hu', 'Hindi'], ['ro', 'Hindi'], ['id', 'Hindi'],
      ['fr', 'Hindi'], ['es', 'Hindi'], ['pt-br', 'Hindi'], ['it', 'Hindi']])
  for (const [id, name, why] of LANGUAGE_NAME_AS_ENGLISH) {
    assert.ok(isLanguageId(id) && id !== 'en', `${id} is no language that translates`)
    assert.ok(name.length > 0 && why.trim().length > 0 && !why.includes('; '), `${id} ${name}: no reason`)
  }
  // 1.11 P2: Hindi and Dutch are names of the registry now — added only where it lacks them.
  const names = [...src().names, ...[{ id: 'hi', english: 'Hindi' }, { id: 'nl', english: 'Dutch' }].filter((x) => !src().names.some((n) => n.english === x.english))]
  const t10 = (dir: string, id: string): string[] => RULES.T10.rule({ ...src(), names }, loadLang(dir, id))
  const de = fixture('german', 'de')
  edit(de, 'l10n/bundle.l10n.de.json', (t) => { t.Hindi = 'Hindi'; t.Dutch = 'Niederländisch' })
  assert.deepEqual(t10(de, 'de'), [])
  edit(de, 'l10n/bundle.l10n.de.json', (t) => { t.Dutch = 'Dutch' })
  assert.deepEqual(t10(de, 'de'), ['de: l10n/bundle.l10n.de.json: the language name "Dutch" is not translated'])
  // 1.11 L5 (pinned and changed: the French case): French is on the list since L5's merge, so the language without an
  // entry is Czech (Hindština) — its "Hindi" must still fail.
  const cs = fixture('german', 'cs')
  edit(cs, 'l10n/bundle.l10n.cs.json', (t) => { t.Hindi = 'Hindi'; t.Dutch = 'Nizozemština' })
  assert.deepEqual(t10(cs, 'cs'), ['cs: l10n/bundle.l10n.cs.json: the language name "Hindi" is not translated'])
})

test('the brief\'s 1.11 sections: a new language, whole — the files, the register per language, Enter, the weekday words in graphemes, the quotation marks, the plurals, the marks, T15\'s message, the gates; and your pending list (1.11 A3, P1)', () => {
  const brief = readFileSync(join(ROOT, 'l10n', 'TRANSLATING.md'), 'utf8')
  const flat = brief.replace(/\s+/g, ' ')
  const whole = flat.indexOf('## 1.11: a new language, whole')
  const list = flat.indexOf('## 1.11: your pending list')
  assert.ok(whole > 0 && list > whole, 'the brief lacks its two 1.11 sections, in this order')
  const a = flat.slice(whole, list)
  for (const needed of [
    // The files, whole, and no list.
    'l10n/parts/<part>.<id>.json', 'package.nls.<id>.json', 'node scripts/merge-l10n.mjs', 'node scripts/nls-sources.mjs <id>',
    'never a pending list', 'the English at the frozen tip', 'the German as a second reference',
    // Register (§3 A4 rule 3, §7a Q16).
    '*ви*', '*आप*', '*Anda*', '*dumneavoastră*', '*Ön*', 'Finnish', 'passive', 'Vietnamese', '*u* or *je*', '**du**',
    'not verified against a style guide',
    // Key names (§3 D5, §7a Q19).
    '`Enter`', '`Ctrl+Enter`', '`⌘+Enter`',
    // Weekday words in graphemes (rule 2), quotation marks (rule 3), T15 (rule 4).
    'grapheme clusters', '`शुक्र`', '`tirs.`', '`tors.`', '`Thứ 2`', '`”…”`', '`»…»`', 'copy what T15 prints',
    // Plurals (rule 5), marks (rule 6), percent (rule 7).
    'Ukrainian', 'Romanian', 'one/few/many/other', 'one/few/other', 'Indonesian and Vietnamese have no plural',
    'U+0387', 'the separator `·`', '`।`', '`;`', 'em dash `—`', '`12,34,567`',
    // The five terms a package names, the report's first line, the gates of A4 rule 6.
    '"prompt"', '"record"', '"entry"', '"keep-warm"', '"cold start"', 'Not a native speaker: the translations are an AI agent\'s.',
    'node scripts/nls-sources.mjs --check --strict <id>', 'node scripts/l10n-rekey.mjs --check', 'test ! -e l10n/pending/<id>.json',
    'systemd-run --user --scope',
  ]) assert.ok(a.includes(needed), `the brief's "a new language, whole" does not say: ${needed}`)
  const b = flat.slice(list, flat.indexOf('## The gates', list))
  assert.ok(flat.indexOf('## The gates', list) > list, 'the gates no longer follow the 1.11 sections')
  for (const needed of ['node scripts/l10n-rekey.mjs --print <id>', '`translate`', '`review`', 'twelve language names', 'nls-add',
    'config.language.description', 'node scripts/nls-sources.mjs <id>', 'test ! -e l10n/pending/<id>.json', 'not answered in 1.11']) {
    assert.ok(b.includes(needed), `the brief's "your pending list" does not say: ${needed}`)
  }
  // The ids a package may own: the registry's twenty-six, the twelve new ones among them.
  for (const [id] of NEW_IN_1_11) assert.ok(flat.includes(`\`${id}\``), `the brief's file table does not name ${id}`)
})

// ---------------------------------------------------------------------------
// 1.12 P1: the frame for 1.12's texts — the names they carry, a name across a line break, the session-name placeholders
// ---------------------------------------------------------------------------

test('T9 takes a name of several words across any run of whitespace — "Claude\\n  Code" is Claude Code, never the name Claude and the English word Code; every name of SAME_IN_EVERY_LANGUAGE so (1.12 D4, L1-O2)', () => {
  assert.deepEqual(wordsOf('Der Claude\n  Code-Client'), ['Der', 'Client'])
  assert.deepEqual(wordsOf('Der Claude Code-Client'), ['Der', 'Client'])
  // The status-line consent's English breaks the name at a line's end: its words hold neither half of it.
  const consent = keyWhere((k) => /Claude\nCode's status line/.test(k))
  assert.equal(wordsOf(consent).some((w) => w === 'Code'), false, 'the consent\'s "Claude\\nCode" leaves the word Code')
  // Every name of several words, split by a line break, an indented one, a no-break space: no word of it is left.
  const spaced = SAME_IN_EVERY_LANGUAGE.map(([w]) => w).filter((w) => w.includes(' '))
  assert.ok(spaced.length >= 10, `only ${spaced.length} names of several words`)
  for (const name of spaced) {
    for (const gap of ['\n', '\n  ', ' ', ' \n']) {
      const text = `語 ${name.replace(/ /g, gap)} 語`
      assert.deepEqual(wordsOf(text), [], `${J(text)} leaves a word`)
      assert.equal(nonLatinLeft(`語 ${name.replace(/ /g, gap)} 語 x`), null, `${J(text)}: T9 reads the name as English`)
    }
  }
  // The pseudo-translation keeps a name split by a line break as it is, the words around it turned (the `s` stays: a unit).
  assert.equal(pseudo('as Claude\nCode\'s status line'), '語 Claude\nCode\'s 語 語')
  assert.equal(pseudo('as Visual\n  Studio Code runs'), '語 Visual\n  Studio Code 語')
  // A space is still no name: two words of a name, each in a text of its own, are what they are.
  assert.deepEqual(wordsOf('Quick\n\nnotes, Pick up'), ['Quick', 'notes', 'Pick', 'up'])
})

test('T9: the names 1.12\'s texts carry are in SAME_IN_EVERY_LANGUAGE, each with its reason — the credentials\' environment variable, service and command, the channels\' services, the protocols (1.12 E1 rule 2)', () => {
  assert.deepEqual(NAMES_OF_1_12.map(([w]) => w), ['CLAUDE_CODE_OAUTH_TOKEN', 'Secret Service', 'secret-tool', 'Slack', 'Discord',
    'Microsoft Teams', 'Mattermost', 'Rocket.Chat', 'Telegram', 'ntfy', 'BotFather', 'SMTP', 'STARTTLS'])
  const names = SAME_IN_EVERY_LANGUAGE.map(([w]) => w)
  assert.equal(new Set(names).size, names.length, 'a name stands twice in SAME_IN_EVERY_LANGUAGE')
  for (const [name, why] of NAMES_OF_1_12) {
    assert.ok(names.includes(name), `${name} is not in SAME_IN_EVERY_LANGUAGE`)
    assert.ok(why.trim().length > 10, `${name}: no reason`)
    // Taken out whole, in a Latin text and in a text of another script, at a line's end too.
    assert.deepEqual(wordsOf(`vor ${name} nach`), ['vor', 'nach'], name)
    assert.equal(nonLatinLeft(`語 ${name} 語 ${name.replace(/ /g, '\n')} 語`), null, name)
  }
  // Three of them in a row are three names, not English left, in a language of another script; three words beside them
  // that no list names still are.
  assert.equal(nonLatinLeft('語 Slack、Discord、Microsoft Teams 語 SMTP STARTTLS 語'), null)
  assert.match(nonLatinLeft('語 Slack or Signal and WhatsApp 語') ?? '', /three Latin words in a row: "or Signal and"/)
})

/** 1.12 D10 rule 2: every t() call of src/ with its arguments' source, and the calls of the name functions — read by the TypeScript parser, as scripts/l10n-extract.mjs reads the keys. */
interface SessionNameScan {
  calls: Array<{ file: string; fn: 't' | 'tr'; key: string; args: string[] }>
  sources: Array<{ file: string; callee: string }>
}
const SESSION_NAME_SCAN = `
const ts = require('typescript')
const fs = require('fs')
const path = require('path')
const root = process.cwd()
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name))
  : e.name.endsWith('.ts') && !e.name.endsWith('.d.ts') ? [path.join(d, e.name)] : []).sort()
const importsT = (sf) => sf.statements.some((s) => ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier)
  && /(^|\\/)i18n$/.test(s.moduleSpecifier.text) && s.importClause && s.importClause.namedBindings
  && ts.isNamedImports(s.importClause.namedBindings)
  && s.importClause.namedBindings.elements.some((el) => el.name.text === 't' && (!el.propertyName || el.propertyName.text === 't')))
const NAMES = new Set(['sessionName', 'sessionShortName', 'sessionIdName'])
const out = { calls: [], sources: [] }
for (const file of walk(path.join(root, 'src'))) {
  const label = path.relative(root, file).split(path.sep).join('/')
  const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const withT = importsT(sf)
  const withTr = sf.statements.some((s) => ts.isFunctionDeclaration(s) && s.name && s.name.text === 'tr')
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const c = node.expression
      const name = ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : ''
      const first = node.arguments[0]
      if (ts.isIdentifier(c) && ((withT && c.text === 't') || (withTr && c.text === 'tr')) && first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) {
        out.calls.push({ file: label, fn: c.text, key: first.text, args: node.arguments.slice(1).map((a) => a.getText(sf)) })
      }
      if (NAMES.has(name)) out.sources.push({ file: label, callee: name })
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
}
process.stdout.write(JSON.stringify(out))
`
let sessionNameScanned: SessionNameScan | null = null
function sessionNameScan(): SessionNameScan {
  if (sessionNameScanned) return sessionNameScanned
  const r = spawnSync(process.execPath, ['-e', SESSION_NAME_SCAN], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  assert.equal(r.status, 0, `the scan of src/ failed:\n${r.stderr}`)
  sessionNameScanned = JSON.parse(r.stdout) as SessionNameScan
  return sessionNameScanned
}

/** The keys a scan finds: a call whose argument holds a carrier of its file, or a call of a name function — `key\u0000{n}\u0000form`. */
function sessionNameKeysOf(scan: SessionNameScan, carriers: ReadonlyArray<readonly [string, string, 'full' | 'short', string]>): string[] {
  const found = new Set<string>()
  for (const c of scan.calls) {
    c.args.forEach((arg, i) => {
      for (const [file, expr, form] of carriers) {
        if (c.file === file && new RegExp(`(?<![\\w$.])${reEsc(expr)}(?![\\w$])`).test(arg)) found.add(`${c.key}\u0000{${i}}\u0000${form}`)
      }
      const direct = /\b(sessionName|sessionShortName|sessionIdName)\s*\(/.exec(arg)
      if (direct) found.add(`${c.key}\u0000{${i}}\u0000${direct[1] === 'sessionShortName' ? 'short' : 'full'}`)
    })
  }
  return [...found].sort()
}

/** 1.12 R1-F5: the page's tr() calls whose argument holds a field a session's name travels in — `key\u0000{n}`. */
function pageNameCallsOf(scan: SessionNameScan): string[] {
  const found = new Set<string>()
  for (const c of scan.calls) {
    if (c.fn !== 'tr') continue
    c.args.forEach((arg, i) => {
      for (const [expr] of SESSION_NAME_PAGE_FIELDS) if (new RegExp(`(?<![\\w$])${reEsc(expr)}(?![\\w$])`).test(arg)) found.add(`${c.key}\u0000{${i}}`)
    })
  }
  return [...found].sort()
}

test('SESSION_NAME_KEYS: every key a t() key of src/ that holds its placeholder, and exactly the keys whose placeholder a session\'s name reaches — found by a scan of every t() call of src/ for the expressions that carry a name; the name functions\' calls pinned (1.12 D10 rules 1, 2)', () => {
  const s = src()
  const keys = SESSION_NAME_KEYS.map(([k]) => k)
  assert.equal(new Set(keys).size, keys.length, 'a key stands twice in SESSION_NAME_KEYS')
  for (const [key, ph, form] of SESSION_NAME_KEYS) {
    assert.ok(s.keys.includes(key), `${J(key)} is no t() key of src/ (any more)`)
    assert.ok(/^\{\d\}$/.test(ph) && key.includes(ph), `${J(key)} does not hold ${ph}`)
    assert.ok(form === 'full' || form === 'short', `${J(key)}: ${form}`)
  }
  // Review L named eight: the keep-warm tooltip's {1}, its screen-reader label's {0}, the four prompt-cache labels, the
  // Records' two. The scan found six more — a session's prompt-cache line.
  assert.deepEqual([SESSION_NAME_KEYS.length, SESSION_NAME_KEYS.filter(([, , f]) => f === 'short').length], [14, 2])
  const scan = sessionNameScan()
  assert.ok(scan.calls.length >= 1000, `the scan read only ${scan.calls.length} t() calls`)
  // The scan and the list: the same keys, the same placeholders, the same forms.
  assert.deepEqual(sessionNameKeysOf(scan, SESSION_NAME_CARRIERS), SESSION_NAME_KEYS.map(([k, ph, f]) => `${k}\u0000${ph}\u0000${f}`).sort())
  // Every carrier carries: a carrier no call uses is stale, and one in a file that does not have it is a typo.
  for (const carrier of SESSION_NAME_CARRIERS) {
    assert.ok(sessionNameKeysOf(scan, [carrier]).length > 0, `no t() call of ${carrier[0]} passes ${carrier[1]}`)
    assert.ok(carrier[3].length > 10, `${carrier[1]}: no source named`)
  }
  // No t() call passes a name function's result itself (the grep of D10 rule 2 finds none).
  assert.deepEqual(scan.calls.filter((c) => c.args.some((a) => /\bsession(?:Short|Id)?Name\s*\(/.test(a))).map((c) => c.key), [])
  // 1.12 R1-F5: the page's tr() calls are in the scan — main.ts's, the one file that defines tr —, and none passes a field
  // a session's name travels in (SESSION_NAME_PAGE_FIELDS); each field names its source.
  const tr = scan.calls.filter((c) => c.fn === 'tr')
  assert.ok(tr.length >= 300, `the scan read only ${tr.length} tr() calls of the page`)
  assert.deepEqual([...new Set(tr.map((c) => c.file))], ['src/webview/main.ts'])
  assert.deepEqual(pageNameCallsOf(scan), [])
  for (const [expr, why] of SESSION_NAME_PAGE_FIELDS) assert.ok(why.length > 10, `${expr}: no source named`)
  // The name functions' calls: where a session's name is made. A new one is a name that may reach a t() argument by an
  // expression this test does not know — trace it, then add its carrier and its keys.
  const counts = new Map<string, number>()
  for (const x of scan.sources) counts.set(`${x.file} ${x.callee}`, (counts.get(`${x.file} ${x.callee}`) ?? 0) + 1)
  assert.deepEqual([...counts.entries()].sort(), SESSION_NAME_SOURCES.map(([f, c, n]): [string, number] => [`${f} ${c}`, n]).sort())
})

test('SESSION_NAME_KEYS\' scan catches a key it does not list, a key it lists that no name reaches, and a name passed by a new expression (1.12 D10 rule 2)', () => {
  const scan = sessionNameScan()
  const listed = SESSION_NAME_KEYS.map(([k, ph, f]) => `${k}\u0000${ph}\u0000${f}`).sort()
  // A carrier gone: its keys are no longer found, and the list names more than the scan.
  const without = SESSION_NAME_CARRIERS.filter(([, expr]) => expr !== 's.name')
  assert.deepEqual(listed.filter((k) => !sessionNameKeysOf(scan, without).includes(k)).map((k) => k.split('\u0000')[0]), ['Largest session {0}: {1}', 'Longest session {0}: {1}'])
  // A t() call that passes a session's name by a carrier, or by a name function itself: the scan finds a key the list lacks.
  const extra: SessionNameScan = {
    calls: [...scan.calls, { file: 'src/cacheWatch.ts', fn: 't', key: 'New line for {0}', args: ['e.name'] },
      { file: 'src/stats.ts', fn: 't', key: 'Short {0} and {1}', args: ['n', 'sessionShortName(id, start, now, tcfg)'] }],
    sources: scan.sources,
  }
  const more = sessionNameKeysOf(extra, SESSION_NAME_CARRIERS).filter((k) => !listed.includes(k))
  assert.deepEqual(more, ['New line for {0}\u0000{0}\u0000full', 'Short {0} and {1}\u0000{1}\u0000short'])
  // The carrier is read in its own file only: `e.name` of another file is another thing.
  const elsewhere: SessionNameScan = { calls: [{ file: 'src/alerts.ts', fn: 't', key: 'Rule {0}', args: ['e.name'] }], sources: [] }
  assert.deepEqual(sessionNameKeysOf(elsewhere, SESSION_NAME_CARRIERS), [])
  // 1.12 R1-F5: a tr() call of the page that passes a tree row's name is caught — by its field, whole —; a bar's label is not.
  const page: SessionNameScan = { calls: [
    { file: 'src/webview/main.ts', fn: 'tr', key: 'Row {0} waits', args: ['esc(it.fullLabel)'] },
    { file: 'src/webview/main.ts', fn: 'tr', key: 'Row {0}: {1}', args: ['kind', 'it.label'] },
    { file: 'src/webview/main.ts', fn: 'tr', key: 'Bar {0}', args: ['esc(s.label)'] },
    { file: 'src/webview/main.ts', fn: 'tr', key: 'Id {0}', args: ['idNames.length'] },
  ], sources: [] }
  assert.deepEqual(pageNameCallsOf(page), ['Row {0} waits\u0000{0}', 'Row {0}: {1}\u0000{1}'])
})

test('the brief\'s 1.12 sections: your pending list — the ledger\'s start, the gates, notifications on a lock screen, alert ≠ notification, the hard wraps, the Keychain and "Always Allow", the chips, the budget example, the ellipsis, "record", the backtick names, the names of 1.12, the terms of 1.11, the report; and the session names — every key of SESSION_NAME_KEYS, the two forms, the four rules (1.12 E1 rule 4, D10 rule 3)', () => {
  const brief = readFileSync(join(ROOT, 'l10n', 'TRANSLATING.md'), 'utf8')
  const flat = brief.replace(/\s+/g, ' ')
  const list = flat.indexOf('## 1.12: your pending list')
  const names = flat.indexOf('## Session names and product names in placeholders (1.12)')
  const gates = flat.indexOf('## The gates')
  assert.ok(flat.indexOf('## 1.11: your pending list') < list && list < names && names < gates, 'the brief lacks its two 1.12 sections after 1.11\'s, before the gates')
  const a = flat.slice(list, names)
  for (const needed of [
    // The ledger, the list, the gates.
    'node scripts/l10n-rekey.mjs --start d39c2df', 'the twenty-four languages beyond English and German',
    '[the 1.10 section](#working-through-your-pending-list-110)', 'node scripts/l10n-rekey.mjs --print <id>', '`translate`', '`review`',
    'node scripts/merge-l10n.mjs', 'node scripts/nls-sources.mjs <id>', '[1.11: a new language, whole](#111-a-new-language-whole)',
    'test ! -e l10n/pending/<id>.json',
    // What is new (§3 E1 rule 4).
    'a phone\'s lock screen: keep them short', 'product name', '(#session-names-and-product-names-in-placeholders-112)',
    '**Alert ≠ notification.**', '`configuration.alerts.title`', 'must differ', 'in-editor popup',
    'hard wraps', 'Apple\'s name', '`Claude Code-credentials`', '"Always Allow"', 'macOS\'s own label', 'keep the English between your quotation marks',
    '"week to date" and "month to date"', 'the word you carried stays unless it is wrong',
    '`config.statusBar.show.enum.budget`', 'T15', 'the English\'s spacing of `…` is not a rule for your language',
    '**"record"** only for a personal best', '(T5)',
    '`chatId`', '`server`', '`host`', '`port`', '`security`', '`user`', '`from`', '`to`', '`format`', '`secretHeader`',
    '`agentWaiting`', '`agentDone`', '`quotaThreshold`', '`quotaExhausted`', '`quotaReset`', '`paceWarning`',
    '`SAME_IN_EVERY_LANGUAGE`', 'session, window, reset, quota, prompt, keep-warm, entry, record',
    'stay open', 'keep the value you have and say so',
    // The report.
    'Not a native speaker: the translations are an AI agent\'s.', 'exit codes',
    'notification, alert, channel, Keychain, secret storage, webhook, cooldown and test message',
    'false positive of the frame named with its key', 'reported, not changed', 'minutes',
  ]) assert.ok(a.includes(needed), `the brief's "1.12: your pending list" does not say: ${needed}`)
  for (const [name] of NAMES_OF_1_12) assert.ok(a.includes(`\`${name}\``), `the brief's 1.12 section does not name ${name}`)
  const b = flat.slice(names, gates)
  for (const needed of [
    '`SESSION_NAME_KEYS`', '**full**', '**short**', '"Session Tue 14:20 · 9d0eb37a"', '"Session 9d0eb37a"', '"Tue 14:20 · 9d0eb37a"',
    '`Session {0} · {1}`', '`Session {0}`', 'the keep-warm tooltip alone in its `{1}`',
    'never write your word for session before the placeholder', 'read twice',
    'agrees with **your word for session**', 'gender', 'Greek',
    '**A case ending cannot attach to a placeholder.**', '`({0})`', '`{0}:`', 'Russian, Czech, Polish, Ukrainian',
    '**A product-name placeholder**', 'Claude Code or Codex', 'never translated, never inflected',
    'which form its placeholder carries',
  ]) assert.ok(b.includes(needed), `the brief's session names section does not say: ${needed}`)
  // Every key of the list, whole, in backticks — in its form's paragraph.
  const full = b.slice(b.indexOf('**full**'), b.indexOf('**short**'))
  const short = b.slice(b.indexOf('**short**'))
  for (const [key, , form] of SESSION_NAME_KEYS) {
    assert.ok((form === 'full' ? full : short).includes(`\`${key}\``), `the brief does not name the ${form} key ${J(key)}`)
  }
  // The T9 rule's paragraph points to the 1.12 names and says a name holds across a line break.
  assert.ok(flat.includes('from 1.12 on the names of [1.12: your pending list](#112-your-pending-list)'))
  assert.ok(flat.includes('a name of several words also where a line break splits it (1.12)'))
})

// ---------------------------------------------------------------------------
// 1.13 P1: the frame for right to left — T16, the arrow, the `arab` fixture and the pseudo-RTL bundle, the names kept, the
// reset-clock slots
// ---------------------------------------------------------------------------

const codePoints = (x: string): string[] => [...x].map((c) => c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0'))

test('NEW_IN_1_13 names Arabic, Hebrew and Persian by code point, and RTL_LANGUAGES is the three — read from the registry\'s languageDir (1.13 §2.1, A4 rules 2–3; P2 retired P1\'s fallback to NEW_IN_1_13\'s ids)', () => {
  assert.deepEqual(NEW_IN_1_13.map(([id]) => id), ['ar', 'he', 'fa'])
  assert.deepEqual(NEW_IN_1_13.map(([, native]) => codePoints(native)), [
    ['0627', '0644', '0639', '0631', '0628', '064A', '0629'],
    ['05E2', '05D1', '05E8', '05D9', '05EA'],
    // FARSI YEH (U+06CC), not the Arabic yeh (U+064A).
    ['0641', '0627', '0631', '0633', '06CC'],
  ])
  for (const [, native] of NEW_IN_1_13) assert.equal(native.normalize('NFC'), native)
  assert.deepEqual([...RTL_LANGUAGES].sort(), ['ar', 'fa', 'he'])
  for (const id of RTL_LANGUAGES) assert.ok(NON_LATIN.has(id), `${id} is written right to left and not in NON_LATIN`)
  // 1.13 P2 (pinned and changed: the registry's function, or P1's fallback while the registry had none of the three): the
  // registry's languageDir — the three of NEW_IN_1_13 right to left, every other language of the registry left to right.
  assert.deepEqual([...RTL_LANGUAGES].sort(), NEW_IN_1_13.map(([id]) => id).sort())
  for (const id of LANGUAGE_IDS) assert.equal(languageDir(id), RTL_LANGUAGES.has(id) ? 'rtl' : 'ltr', id)
})

test('T16 catches a bidi control, a digit of another script, an Arabic presentation form and a turned placeholder in the arab fixture under ar — each clause with its own message — and lets ZWNJ and ZWJ stand (1.13 A4 rule 1)', () => {
  const clean = fixture('arab', 'ar')
  assert.deepEqual(run('T16', clean, 'ar'), [])
  const key = keyWhere((k) => k === 'Refresh')
  // (a) An isolate typed into a value (RLI … PDI), and an RLM in a manifest value.
  const a = fixture('arab', 'ar')
  editKey(a, 'ar', key, (v) => `⁧${v}⁩`)
  edit(a, 'package.nls.ar.json', (t) => { t.description = `‏${t.description}` })
  caught('T16', a, 'ar', clean, `${J(key)} writes a bidi control the key lacks`, 'U+2067 U+2069', 'package.nls.ar.json: description writes a bidi control', 'U+200F')
  // (b) Arabic-Indic digits: ٣٠ for the key's 30, ٢٥ for the manifest example's 25.
  const b = fixture('arab', 'ar')
  editKey(b, 'ar', '30 days', (v) => v.replace('30', '٣٠'))
  edit(b, 'package.nls.ar.json', (t) => {
    assert.ok(t['config.resetFormat.enum.relative'].includes('25%'), t['config.resetFormat.enum.relative'])
    t['config.resetFormat.enum.relative'] = t['config.resetFormat.enum.relative'].replace('25%', '٢٥%')
  })
  caught('T16', b, 'ar', clean, '"30 days" writes a digit of another script', 'U+0663 U+0660', 'config.resetFormat.enum.relative writes a digit of another script', 'U+0662 U+0665')
  // (c) A shaped letter pasted from a PDF: ﻛ (U+FEDB, KAF INITIAL FORM) for ك.
  const c = fixture('arab', 'ar')
  editKey(c, 'ar', key, (v) => v.replace('ك', 'ﻛ'))
  caught('T16', c, 'ar', clean, `${J(key)} writes an Arabic presentation form`, 'U+FEDB')
  // (d) A placeholder typed in visual order, and one in Arabic-Indic digits.
  const withZero = keyWhere((k) => /^[^{}]*\{0\}[^{}]*$/.test(k) && !k.includes('`'))
  const d = fixture('arab', 'ar')
  editKey(d, 'ar', withZero, (v) => v.replace('{0}', '}0{'))
  caught('T16', d, 'ar', clean, `${J(withZero)} writes a placeholder turned or in other digits`, '"}0{"')
  const e = fixture('arab', 'ar')
  editKey(e, 'ar', withZero, (v) => v.replace('{0}', '{٠}'))
  caught('T16', e, 'ar', clean, `${J(withZero)} writes a placeholder turned or in other digits`, '"{٠}"', 'writes a digit of another script')
  // Persian orthography: ZWNJ inside a word (سه‌شنبه), and ZWJ, are no bidi controls.
  const zw = fixture('arab', 'ar')
  editKey(zw, 'ar', key, (v) => `${v} سه‌شنبه ك‍`)
  assert.deepEqual(run('T16', zw, 'ar'), [])
  // In every language, not only the ones written right to left: a Devanagari digit in the deva fixture, an RLM in German.
  const hi = fixture('deva', 'hi')
  editKey(hi, 'hi', '30 days', (v) => v.replace('30', '३०'))
  caught('T16', hi, 'hi', fixture('deva', 'hi'), '"30 days" writes a digit of another script', 'U+0969 U+0966')
  const de = fixture('german', 'fr')
  editKey(de, 'fr', key, (v) => `${v}‏`)
  caught('T16', de, 'fr', fixture('german', 'fr'), `${J(key)} writes a bidi control`, 'U+200F')
})

test('T16 over the files on disk: none of the twenty-eight carries a bidi control, a foreign digit, a presentation form or a turned placeholder — Arabic, Hebrew and Persian among them —, the scan counted, every bundle and manifest value (1.13 A4 rule 9; P7)', () => {
  let values = 0
  const problems: string[] = []
  for (const id of ON_DISK) {
    const l = loadLang(ROOT, id)
    values += entries(l.bundle).length + Object.keys(l.nls ?? {}).length
    problems.push(...RULES.T16.rule(src(), l))
  }
  assert.deepEqual(problems, [])
  // 1.13 P7 (pinned and changed: the twenty-five of 1.12, at least): at the join every language of the registry but
  // English is on disk — German, the twenty-four and the three written right to left.
  const atLeast = PENDING_ALLOWED ? 25 : LANGUAGES.length - 1
  assert.ok(ON_DISK.length >= atLeast && values >= atLeast * 1500, `only ${values} values read in ${ON_DISK.length} languages`)
  if (!PENDING_ALLOWED) assert.deepEqual(ON_DISK.filter((id) => RTL_LANGUAGES.has(id)), ['ar', 'he', 'fa'])
})

/** 1.14 B3: a key of src/ with a line break whose English starts so — the one key of each kind T17's tests work on. */
function wrappedKey(start: string, lines: number): string {
  return keyWhere((k) => k.startsWith(start) && k.split('\n').length === lines)
}

test('T17 catches a hard-wrapped value with a line more, a line of 101 characters, a paragraph value with a line more and a manifest value missing a line of its list — on the real files of Hebrew, Persian and Arabic —, lets a line of 100 and a paragraph\'s long line stand, and exempts a listed key only while lists are allowed (1.14 B3 rules 1, 4)', () => {
  // The four synthetic languages pass it (their lines are the English's), the arab fixture among them.
  assert.deepEqual(run('T17', fixture('arab', 'ar'), 'ar'), [])
  const hookUp = wrappedKey('An existing status-line command is kept', 3)
  const codex = wrappedKey('• Codex — the local "codex app-server" is started, kept running', 2)
  const keychain = wrappedKey('Claude Code keeps its access token in the Keychain item', 3)
  assert.ok(hookUp.split('\n').every((x) => graphemes(x) <= HARD_WRAP_MAX) && codex.split('\n').every((x) => graphemes(x) <= HARD_WRAP_MAX))
  assert.ok(keychain.split('\n').some((x) => graphemes(x) > HARD_WRAP_MAX), 'the Keychain paragraph is no paragraph key')
  // (a) 1.13 Review L's case: a Hebrew consent value of three lines written in four — the key is on he's 1.14 list (the
  // ledger's T17 review), so it is exempt while lists are allowed and caught at the join.
  const heClean = realFiles('he')
  const he = realFiles('he')
  const breakOnce = (v: string): string => { const i = v.indexOf(' ', 20); assert.ok(i > 0 && i < v.indexOf('\n')); return `${v.slice(0, i)}\n${v.slice(i + 1)}` }
  editKey(he, 'he', hookUp, breakOnce)
  // 1.14 O1 (pinned and changed: the list): he's 1.14 list is applied and gone from the repository, so the mutated copy
  // is given a list of its own that names the key as the ledger's T17 review did — the exemption is the rule's while
  // lists are allowed, whatever is on disk; the clean copy keeps none, and the join reads none.
  const heList = join(he, PENDING_FILE('he'))
  mkdirSync(join(heList, '..'), { recursive: true })
  writeFileSync(heList, `${JSON.stringify({ v: 1, applied: loadLang(ROOT, 'he').ledger ?? 0,
    bundle: { [hookUp]: { parts: ['text'], state: 'review', why: 'T17 (1.14): the English\'s hard wraps' } }, nls: {} }, null, 2)}\n`, 'utf8')
  assert.equal(pendingKey(loadLang(he, 'he', true), hookUp)?.state, 'review', 'the key is not on he\'s list')
  assert.deepEqual(run('T17', he, 'he', true), [])
  caughtAs(false, 'T17', he, 'he', heClean, `${J(hookUp)} has 4 line(s), its key 3 — a hard-wrapped value keeps the English's line count`)
  // The same in a paragraph value, which no list names: a line more is caught; a line far past 100 is no problem there.
  const para = realFiles('he')
  editKey(para, 'he', keychain, breakOnce)
  caught('T17', para, 'he', heClean, `${J(keychain)} has 4 line(s), its key 3 — a paragraph value keeps the English's line count`)
  const long = realFiles('he')
  editKey(long, 'he', keychain, (v) => { const [a, ...rest] = v.split('\n'); return [`${a} ${'א'.repeat(300)}`, ...rest].join('\n') })
  assert.deepEqual(run('T17', long, 'he'), [])
  // (b) A hard-wrapped Persian line of 101 characters is caught, one of exactly 100 stands.
  const faClean = realFiles('fa')
  const fa = realFiles('fa')
  editKey(fa, 'fa', codex, (v) => { const [, ...rest] = v.split('\n'); return ['ب'.repeat(101), ...rest].join('\n') })
  caught('T17', fa, 'fa', faClean, `${J(codex)}: line 1 has 101 characters, more than 100`)
  const hundred = realFiles('fa')
  editKey(hundred, 'fa', codex, (v) => { const [, ...rest] = v.split('\n'); return ['ب'.repeat(100), ...rest].join('\n') })
  assert.deepEqual(run('T17', hundred, 'fa'), [])
  // Grapheme clusters, not code points: a Hindi line of 60 × शु (two code points, one character) is 60 characters.
  const hi = realFiles('fa')
  editKey(hi, 'fa', codex, (v) => { const [, ...rest] = v.split('\n'); return ['शु'.repeat(60), ...rest].join('\n') })
  assert.deepEqual(run('T17', hi, 'fa'), [])
  // (c) A manifest value with a line break inside a paragraph: the walkthrough's links in Arabic, two joined into one line.
  const arClean = realFiles('ar')
  const ar = realFiles('ar')
  const links = 'walkthrough.getStarted.quotaSources.description'
  edit(ar, 'package.nls.ar.json', (t) => {
    const at = t[links].indexOf(')\n[')
    assert.ok(at > 0, t[links])
    t[links] = `${t[links].slice(0, at + 1)} ${t[links].slice(at + 2)}`
  })
  const want = src().english[links].split('\n').length
  caught('T17', ar, 'ar', arClean, `package.nls.ar.json: ${links} has ${want - 1} line(s), the English ${want}`)
  // (d) 1.14 Review 1 F3: a value whose English is one line stays one line — a runtime key and a manifest key of Arabic,
  // neither on its list, each given a line break; the files on disk hold none (the test below).
  const arLang = loadLang(ROOT, 'ar')
  const breakOne = (v: string): string => { const i = v.indexOf(' ', 20); assert.ok(i > 0 && !v.includes('\n'), v); return `${v.slice(0, i)}\n${v.slice(i + 1)}` }
  const oneLine = keyWhere((k) => !k.includes('\n') && k.length > 60 && pendingKey(arLang, k) === null && (arLang.bundle?.[k] ?? '').indexOf(' ', 20) > 0)
  const arOne = realFiles('ar')
  editKey(arOne, 'ar', oneLine, breakOne)
  caught('T17', arOne, 'ar', arClean, `${J(oneLine)} has 2 line(s), its key one — a value whose English is one line stays one line`)
  // 2.0 P7 (pinned and changed: the manifest's first long one-line value, `description`, is on ar's 2.0 list — a key the
  // list names is exempt while lists are allowed, so the case takes one the manifest part of the list does not name).
  const manifestOne = Object.entries(src().english).find(([k, v]) => !v.includes('\n') && v.length > 60 && pendingKey(arLang, k) === null && !nlsPending(arLang, k) && (arLang.nls?.[k] ?? '').indexOf(' ', 20) > 0)
  assert.ok(manifestOne, 'no one-line manifest value off the list')
  const arNls = realFiles('ar')
  edit(arNls, 'package.nls.ar.json', (t) => { t[manifestOne![0]] = breakOne(t[manifestOne![0]]) })
  caught('T17', arNls, 'ar', arClean, `package.nls.ar.json: ${manifestOne![0]} has 2 line(s), the English one — a value whose English is one line stays one line`)
})

test('T17 over the files on disk: every language, German among them, keeps the English\'s wraps — the German three re-wrapped (R3-N2-113), Arabic, Hebrew and Persian as 1.13 wrote them, and what a language of 1.9 or 1.11 wrapped otherwise on its list for review, held to the rule at the join; the keys counted (1.14 B3 rules 2, 3)', () => {
  const s = src()
  const wrapped = s.keys.filter((k) => k.includes('\n'))
  const hard = wrapped.filter((k) => k.split('\n').every((x) => graphemes(x) <= HARD_WRAP_MAX))
  const lists = Object.keys(s.english).filter((k) => s.english[k].replace(/\n\n/g, '').includes('\n'))
  // 1.14 P1: fourteen runtime keys with a line break — thirteen hard-wrapped, the Keychain paragraph — and seven manifest
  // values with a line break inside a paragraph (six JSON examples, the walkthrough's links); a later key adds to them.
  assert.ok(hard.length >= 13 && wrapped.length - hard.length >= 1 && lists.length >= 7, `${hard.length} + ${wrapped.length - hard.length} runtime keys, ${lists.length} manifest keys`)
  const problems: string[] = []
  for (const id of ON_DISK) problems.push(...RULES.T17.rule(s, loadLang(ROOT, id)))
  assert.deepEqual(problems, [])
  // German has no list: it is held now. The three values that missed the rule keep the English's line count.
  const german = readTable(join(ROOT, 'l10n', 'bundle.l10n.de.json'))
  const three = [wrappedKey('"Token Pace: Disconnect Claude Status Line" restores', 4), wrappedKey('To read quota figures without any network access', 6),
    wrappedKey('• Claude — GET https://api.anthropic.com/api/oauth/usage, using Claude Code\'s access token: from\n  CLAUDE_CODE_OAUTH_TOKEN if it is set, else from ~/.claude/.credentials.json.', 4)]
  assert.deepEqual(three.map((k) => german[k].split('\n').length), [4, 6, 4])
  assert.ok(three.every((k) => german[k].split('\n').every((x) => graphemes(x) <= HARD_WRAP_MAX)))
  // Held at the join (no list read): what a language misses is exactly what its list names for review — nothing else.
  for (const id of ON_DISK) {
    const listed = loadLang(ROOT, id)
    const strict = RULES.T17.rule(s, loadLang(ROOT, id, false))
    const unlisted = strict.filter((p) => !wrapped.some((k) => p.includes(J(k)) && pendingKey(listed, k)?.state === 'review'))
    assert.deepEqual(unlisted, [], `${id}: a T17 problem its list does not name`)
    if (RTL_LANGUAGES.has(id) || id === 'de') assert.deepEqual(strict, [], `${id} wrapped otherwise`)
  }
})

test('T9 catches three Latin words in a row in the arab fixture under ar — ar is in NON_LATIN — and two Latin names and a code span pass (1.13 A4 rule 2)', () => {
  const clean = fixture('arab', 'ar')
  const key = keyWhere((k) => k === 'Not enough data for a summary yet.')
  const dir = fixture('arab', 'ar')
  editKey(dir, 'ar', key, () => `${ARAB_WORD}: not enough data yet`)
  caught('T9', dir, 'ar', clean, J(key), 'three Latin words in a row: "not enough data"')
  const two = fixture('arab', 'ar')
  editKey(two, 'ar', key, () => `${ARAB_WORD} Claude Code ${ARAB_WORD} \`tokenPace.x\` data yet`)
  assert.deepEqual(run('T9', two, 'ar'), [])
})

test('T4 counts → and ← as one mark in a language written right to left — the arab fixture\'s ← passes, an arrow dropped or doubled fails; in a left-to-right language ← is no →; no verdict of the twenty-five changes (1.13 A4 rule 3, §7a Q31)', () => {
  const clean = fixture('arab', 'ar')
  const key = keyWhere((k) => k === 'scroll sideways for the remaining columns →')
  assert.equal(readTable(join(clean, 'l10n', 'bundle.l10n.ar.json'))[key], `${Array(6).fill(ARAB_WORD).join(' ')} ←`)
  assert.deepEqual(run('T4', clean, 'ar'), [])
  const dropped = fixture('arab', 'ar')
  editKey(dropped, 'ar', key, (v) => v.replace(' ←', ''))
  caught('T4', dropped, 'ar', clean, `${J(key)} has 0 × → or ←, its key 1`)
  const doubled = fixture('arab', 'ar')
  editKey(doubled, 'ar', key, (v) => `→ ${v}`)
  caught('T4', doubled, 'ar', clean, `${J(key)} has 2 × → or ←, its key 1`)
  // The English's → kept in a right-to-left value is fine too — a chart's axis stays left to right (A6 rule 5).
  const kept = fixture('arab', 'ar')
  editKey(kept, 'ar', key, (v) => v.replace('←', '→'))
  assert.deepEqual(run('T4', kept, 'ar'), [])
  // Left to right: the rule does not apply, and a ← for the key's → is a lost → there.
  const cleanJa = fixture('pseudo', 'ja')
  const ja = fixture('pseudo', 'ja')
  editKey(ja, 'ja', key, (v) => v.replace('→', '←'))
  caught('T4', ja, 'ja', cleanJa, `${J(key)} has 0 × →, its key 1`)
  // Over the files on disk: no value of a language written left to right would be judged otherwise by the arrow rule — so
  // it changes no verdict of the twenty-five (and applies to none of them).
  const changed: string[] = []
  for (const id of ON_DISK) {
    if (RTL_LANGUAGES.has(id)) continue
    for (const [k, v] of entries(loadLang(ROOT, id).bundle)) {
      const [nk, nv] = [k.normalize('NFC'), v.normalize('NFC')]
      const ltr = count(nv, '→') === count(nk, '→')
      const rtl = count(nv, '→') + count(nv, '←') === count(nk, '→') + count(nk, '←')
      if (ltr !== rtl) changed.push(`${id}: ${J(k)}`)
    }
  }
  assert.deepEqual(changed, [])
})

test('the pseudo-RTL bundle (test/helpers/nls.ts) is the arab fixture: every t() key as كلمة with → turned ←, the names, code and placeholders kept, no bidi control — made by the frame\'s own pattern (1.13 A4 rule 6)', () => {
  const s = src()
  // The helper reads the frame's names from this file: the same list, in its order.
  assert.deepEqual(frameKeptNames(), SAME_IN_EVERY_LANGUAGE.map(([w]) => w))
  assert.equal(protectedPattern(frameKeptNames()).source, PROTECTED.source)
  // And the guard's one word beside the names (`security`, macOS's tool): the pseudo-RTL text keeps what the guard holds.
  assert.deepEqual(KEPT_NAMES.filter((w) => !NAMES_OF_1_12.some(([n]) => n === w)), [...KEPT_WORDS])
  assert.equal(pseudoRtl('Token Pace reads it with macOS\'s security tool'), `Token Pace ${ARAB_WORD} ${ARAB_WORD} ${ARAB_WORD} macOS's security ${ARAB_WORD}`)
  assert.deepEqual(codePoints(ARAB_WORD), ['0643', '0644', '0645', '0629'])
  assert.equal(graphemes(ARAB_WORD), 4)
  const bundle = pseudoRtlBundle()
  assert.deepEqual(Object.keys(bundle), sorted(s.keys))
  assert.deepEqual(bundle, readTable(join(fixture('arab', 'ar'), 'l10n', 'bundle.l10n.ar.json')))
  for (const [k, v] of Object.entries(bundle)) {
    assert.deepEqual(v.match(BIDI_CONTROL_CHARS), null, J(k))
    assert.deepEqual(placeholders(v), placeholders(k), J(k))
    assert.equal(count(v, '←'), count(k, '→'), J(k))
    assert.equal(count(v, '→'), 0, J(k))
    assert.equal(nonLatinLeft(v), null, J(k))
  }
  assert.equal(pseudoRtl('Refresh'), ARAB_WORD)
  assert.equal(pseudoRtl('Token Pace reads `~/.claude` for Claude Code — {0} → {1}'), `Token Pace ${ARAB_WORD} \`~/.claude\` ${ARAB_WORD} Claude Code — {0} ← {1}`)
  // Nothing of it is on disk: the files the frame needs are written into its own temporary directories.
  assert.equal(existsSync(join(ROOT, 'l10n', 'bundle.l10n.ar.json')) && !isLanguageId('ar'), false)
})

test('the kept-names guard holds the arab fixture as it holds the twenty-four — every name kept, a Telegram in Arabic letters caught — and catches a name dropped from a copy of a real language (1.13 A4 rule 8, §5 Review 1)', () => {
  const s = src()
  const keys = notifyTextKeys()
  assert.deepEqual(keptNamesLeft(s, loadLang(fixture('arab', 'ar'), 'ar'), keys), [])
  const telegram = keyWhere((k) => keptCount(k, 'Telegram') > 0)
  const dir = fixture('arab', 'ar')
  editKey(dir, 'ar', telegram, (v) => v.replace(/Telegram/g, 'تيليجرام'))
  assert.ok(keptNamesLeft(s, loadLang(dir, 'ar'), keys).some((p) => p.includes(J(telegram)) && p.includes('keeps Telegram 0×')))
  // A copy of the Russian files with one name taken out of one value: the guard is not vacuous on real files.
  const ru = realFiles('ru')
  assert.deepEqual(keptNamesLeft(s, loadLang(ru, 'ru'), keys), [])
  const value = readTable(join(ru, 'l10n', 'bundle.l10n.ru.json'))[telegram]
  assert.ok(value.includes('Telegram'), value)
  editKey(ru, 'ru', telegram, (v) => v.replace('Telegram', 'Телеграм'))
  assert.ok(keptNamesLeft(s, loadLang(ru, 'ru'), keys).some((p) => p.startsWith('ru: ') && p.includes(J(telegram)) && p.includes('keeps Telegram')))
})

test('NOTIFY_TEXT_KEYS_1_12 is the seventeen notification texts of 1.12\'s ledger (n=59–75, add, host) — a literal of history, each a key of the bundle in the host part (1.13 E1 rule 3, A4 rule 8)', () => {
  const s = src()
  assert.equal(NOTIFY_TEXT_KEYS_1_12.length, 17)
  assert.equal(new Set(NOTIFY_TEXT_KEYS_1_12).size, 17)
  for (const k of NOTIFY_TEXT_KEYS_1_12) {
    assert.ok(s.keys.includes(k), `${J(k)} is not a key of the bundle`)
    assert.ok(s.germanParts.host.includes(k), `${J(k)} is not in the host part`)
  }
  // Six titles, nine event sentences, the test message and its answer.
  assert.equal(NOTIFY_TEXT_KEYS_1_12.filter((k) => k.startsWith('Token Pace: ')).length, 7)
  assert.deepEqual(notifyTextKeys(), [...NOTIFY_TEXT_KEYS_1_12])
})

/** 1.13 B5 rule 1: every t() and tr() call of the scanned files with the arguments a reset clock reaches — read by the TypeScript parser. */
/** What the clock scan finds (CLOCK_SCAN). */
interface ClockScan {
  found: Array<{ file: string; fn: 't' | 'tr'; key: string; ph: string; line: number }>
  calls: { t: number; tr: number }
  /**
   * The fields followed: every field a clock is written into, or — with a `follow` list — those of the list that are; since
   * 1.14 P2 also a field that holds a function returning a clock, whose call is one (the explanation input's formatters).
   */
  fields: string[]
  /** 1.14: the fields a clock is written into that the spec's `follow` list does not name, each with its sites. */
  unfollowed: Record<string, string[]>
  sources: Array<{ file: string; callee: string; line: number }>
}
/**
 * What a clock is, for the scan: `sources` the callees whose call is one — `clock` always, `formatReset` unless its format
 * is the literal `relative` or `none` —, `counted` the callees whose calls the scan lists (the SOURCES pins), `follow` the
 * fields it follows into every `.field` access (null: every field a clock is written into, as 1.13's reset-clock scan did),
 * and `params` whether a clock passed to a local function is followed into its parameter and a function passed as an
 * argument that returns one makes the call one (1.14 B2 rule 1).
 */
interface ClockScanSpec {
  sources: Record<string, 'clock' | 'formatReset'>
  counted: string[]
  follow: string[] | null
  params: boolean
}
/**
 * 1.13 B5 rule 3: the reset clock — `resetClock`, `formatReset`'s absolute and `both` forms. 1.14 P1: the scan is CLOCK_SCAN
 * with this spec; following a clock into a function's parameter and out of a function argument changed none of its slots.
 */
const RESET_CLOCK_SPEC: ClockScanSpec = {
  sources: { resetClock: 'clock', formatReset: 'formatReset' }, counted: ['resetClock', 'formatReset'], follow: null, params: true,
}
/**
 * 1.14 B2 rule 1: the clock stamp — `clockStamp`, and agentTreeBuild.ts's `stamp` wrapper counted beside it (the scan finds
 * the wrapper as a local function that returns one). The fields followed are CLOCK_STAMP_FIELDS' followed ones.
 */
const CLOCK_STAMP_SPEC: ClockScanSpec = {
  sources: { clockStamp: 'clock' }, counted: ['clockStamp', 'stamp'], follow: CLOCK_STAMP_FIELDS.filter(([, f]) => f).map(([n]) => n), params: true,
}
/**
 * The scan (1.13 B5 rule 3's, generalised by 1.14 P1 for B2 rule 1 — one scan, a spec per kind of clock): its spec as the
 * first argument (JSON), then the directories (src/ by default), every `.ts` file. A value is a clock when it is a call of
 * a source; a variable, a local function (its returned value) or an object field bound to one (every field, or the
 * spec's `follow` list — a field outside it is recorded in `unfollowed` and not followed), and a call of a field bound to
 * a function that returns one (`i.resetClock(ms)`, `i.stamp(ms)`: paceExplain.ts's input — 1.14 P2); a conditional, `??` or `||`
 * with one in a branch; a wrapper call with one as an argument (`estimate(…)`, `esc(…)`) or a method of one; with
 * `params`, a call with a function argument that returns one (`or(v, (x) => stamp(x, …))`), and inside a local function
 * the parameter a clock is passed to (`hookSentence(w, stamp(…))`) — a parameter's clock reaches a t() slot and the
 * variables bound to it there, never the function's returned value (else every `esc(…)` of the page would be one). A t()
 * or tr() call is a barrier — its result is a sentence, not a clock —, and a text that merely contains a clock (a
 * template, a `+`) is followed into a t() argument only, never into a binding. Scopes are functions (a block's shadowing
 * is ignored). 1.15 P2 (A2 rule 3): the parameter door opens across files — a call of a function a file imports by name
 * from another scanned file (a relative module) follows its arguments into that function's parameters as a local call
 * does, and a function passed as an argument that returns one makes the parameter's calls clocks inside the function
 * (`promptCacheText(r, now, (ms) => clockStamp(ms, now, tcfg), …)`: its `stamp(expires)`) — for a t() slot there, never
 * for the function's returned value.
 */
const CLOCK_SCAN = `
const ts = require('typescript')
const fs = require('fs')
const path = require('path')
const root = process.cwd()
const spec = JSON.parse(process.argv[1])
const dirs = process.argv.length > 2 ? process.argv.slice(2) : [path.join(root, 'src')]
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name))
  : e.name.endsWith('.ts') && !e.name.endsWith('.d.ts') ? [path.join(d, e.name)] : []).sort()
const importsT = (sf) => sf.statements.some((s) => ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier)
  && /(^|\\/)i18n$/.test(s.moduleSpecifier.text) && s.importClause && s.importClause.namedBindings
  && ts.isNamedImports(s.importClause.namedBindings)
  && s.importClause.namedBindings.elements.some((el) => el.name.text === 't' && (!el.propertyName || el.propertyName.text === 't')))
const files = dirs.flatMap(walk).map((file) => {
  const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  return { label: path.relative(root, file).split(path.sep).join('/'), sf, withT: importsT(sf),
    withTr: sf.statements.some((s) => ts.isFunctionDeclaration(s) && s.name && s.name.text === 'tr') }
})
const isScope = (n) => ts.isSourceFile(n) || ts.isFunctionLike(n)
const scopeOf = (n) => { let p = n.parent; while (p && !isScope(p)) p = p.parent; return p }
const vars = new Map()
const pvars = new Map()
const pfns = new Map()
const fns = new Map()
const decls = new Map()
const fields = new Set()
const fnFields = new Set()
const unfollowed = new Map()
const add = (m, scope, name) => { if (!m.has(scope)) m.set(scope, new Set()); if (m.get(scope).has(name)) return false; m.get(scope).add(name); return true }
const bound = (m, node, name) => { for (let p = node.parent; p; p = p.parent) if (isScope(p) && m.has(p) && m.get(p).has(name)) return true; return false }
const declOf = (node, name) => { for (let p = node.parent; p; p = p.parent) if (isScope(p) && decls.has(p) && decls.get(p).has(name)) return decls.get(p).get(name); return null }
// TypeScript keeps a file's name with forward slashes, on Windows too; importedOf asks with the platform's own.
const bySource = new Map(files.map((f) => [path.resolve(f.sf.fileName), f.sf]))
const importedOf = (sf, name) => {
  for (const s of sf.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier) || !s.moduleSpecifier.text.startsWith('.')) continue
    const nb = s.importClause && s.importClause.namedBindings
    if (!nb || !ts.isNamedImports(nb)) continue
    const el = nb.elements.find((x) => x.name.text === name)
    if (!el) continue
    const target = bySource.get(path.resolve(path.dirname(sf.fileName), s.moduleSpecifier.text) + '.ts')
    const top = target && decls.get(target)
    return top && top.has(el.propertyName ? el.propertyName.text : name) ? top.get(el.propertyName ? el.propertyName.text : name) : null
  }
  return null
}
const isTr = (c) => ts.isIdentifier(c.expression) && (c.expression.text === 't' || c.expression.text === 'tr')
const relative = (c) => !!c.arguments[2] && ts.isStringLiteral(c.arguments[2]) && (c.arguments[2].text === 'relative' || c.arguments[2].text === 'none')
const isFnLit = (a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a)
function carries(e, texts, viaParams) {
  if (!e) return false
  if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e)) return carries(e.expression, texts, viaParams)
  if (ts.isConditionalExpression(e)) return carries(e.whenTrue, texts, viaParams) || carries(e.whenFalse, texts, viaParams)
  if (ts.isBinaryExpression(e) && (e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || e.operatorToken.kind === ts.SyntaxKind.BarBarToken)) return carries(e.left, texts, viaParams) || carries(e.right, texts, viaParams)
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) return texts && (carries(e.left, texts, viaParams) || carries(e.right, texts, viaParams))
  if (ts.isTemplateExpression(e)) return texts && e.templateSpans.some((s) => carries(s.expression, texts, viaParams))
  if (ts.isIdentifier(e)) return bound(vars, e, e.text) || (viaParams && bound(pvars, e, e.text))
  if (ts.isPropertyAccessExpression(e)) return fields.has(e.name.text)
  if (ts.isCallExpression(e)) {
    if (isTr(e)) return false
    const c = e.expression
    if (ts.isIdentifier(c)) {
      const kind = spec.sources[c.text]
      if (kind === 'clock') return true
      if (kind === 'formatReset') return !relative(e)
      if (bound(fns, e, c.text)) return true
      if (viaParams && bound(pfns, e, c.text)) return true
    }
    if (ts.isPropertyAccessExpression(c) && fnFields.has(c.name.text)) return true
    if (ts.isPropertyAccessExpression(c) && carries(c.expression, false, viaParams)) return true
    if (spec.params && e.arguments.some((a) => isFnLit(a) && returnsOf(a).some((r) => carries(r, false, false)))) return true
    return e.arguments.some((a) => carries(a, false, viaParams))
  }
  return false
}
const returnsOf = (fn) => {
  if (fn.body && !ts.isBlock(fn.body)) return [fn.body]
  const out = []
  const visit = (n) => { if (n !== fn && ts.isFunctionLike(n)) return; if (ts.isReturnStatement(n) && n.expression) out.push(n.expression); ts.forEachChild(n, visit) }
  if (fn.body) visit(fn.body)
  return out
}
for (const { sf } of files) {
  const visit = (n) => {
    if (ts.isFunctionDeclaration(n) && n.name && n.body) { if (!decls.has(scopeOf(n))) decls.set(scopeOf(n), new Map()); decls.get(scopeOf(n)).set(n.name.text, n) }
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && isFnLit(n.initializer)) { if (!decls.has(scopeOf(n))) decls.set(scopeOf(n), new Map()); decls.get(scopeOf(n)).set(n.name.text, n.initializer) }
    ts.forEachChild(n, visit)
  }
  visit(sf)
}
const field = (name, sf, n, set = fields) => {
  if (set.has(name)) return false
  if (spec.follow === null || spec.follow.includes(name)) { set.add(name); return true }
  if (!unfollowed.has(name)) unfollowed.set(name, [])
  const at = path.relative(root, sf.fileName).split(path.sep).join('/') + ':' + (sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1)
  if (!unfollowed.get(name).includes(at)) unfollowed.get(name).push(at)
  return false
}
for (let changed = true, round = 0; changed && round < 20; round++) {
  changed = false
  for (const { sf } of files) {
    const visit = (n) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
        const init = n.initializer
        if (isFnLit(init)) {
          if (returnsOf(init).some((r) => carries(r, false, false))) changed = add(fns, scopeOf(n), n.name.text) || changed
        } else if (carries(init, false, false)) changed = add(vars, scopeOf(n), n.name.text) || changed
        else if (spec.params && carries(init, false, true)) changed = add(pvars, scopeOf(n), n.name.text) || changed
      }
      if (ts.isFunctionDeclaration(n) && n.name && returnsOf(n).some((r) => carries(r, false, false))) changed = add(fns, scopeOf(n), n.name.text) || changed
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left)) {
        if (carries(n.right, false, false)) changed = add(vars, scopeOf(n), n.left.text) || changed
        else if (spec.params && carries(n.right, false, true)) changed = add(pvars, scopeOf(n), n.left.text) || changed
      }
      if (ts.isPropertyAssignment(n) && (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name)) && carries(n.initializer, false, false)) changed = field(n.name.text, sf, n) || changed
      if (ts.isPropertyAssignment(n) && (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name)) && isFnLit(n.initializer)
        && returnsOf(n.initializer).some((r) => carries(r, false, false))) changed = field(n.name.text, sf, n, fnFields) || changed
      if (ts.isShorthandPropertyAssignment(n) && bound(vars, n, n.name.text)) changed = field(n.name.text, sf, n) || changed
      if (spec.params && ts.isCallExpression(n) && ts.isIdentifier(n.expression) && !isTr(n)) {
        const fn = declOf(n, n.expression.text) || importedOf(n.getSourceFile(), n.expression.text)
        if (fn) n.arguments.forEach((a, i) => {
          const p = fn.parameters[i]
          if (p && ts.isIdentifier(p.name) && carries(a, false, true)) changed = add(pvars, fn, p.name.text) || changed
          if (p && ts.isIdentifier(p.name) && isFnLit(a) && returnsOf(a).some((r) => carries(r, false, false))) changed = add(pfns, fn, p.name.text) || changed
        })
      }
      ts.forEachChild(n, visit)
    }
    visit(sf)
  }
}
const out = { found: [], calls: { t: 0, tr: 0 }, fields: [...new Set([...fields, ...fnFields])].sort(), unfollowed: Object.fromEntries([...unfollowed.entries()].sort()), sources: [] }
for (const { label, sf, withT, withTr } of files) {
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
      const c = n.expression.text
      const first = n.arguments[0]
      const line = sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1
      if (((withT && c === 't') || (withTr && c === 'tr')) && first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first))) {
        out.calls[c]++
        n.arguments.slice(1).forEach((a, i) => { if (carries(a, true, true)) out.found.push({ file: label, fn: c, key: first.text, ph: '{' + i + '}', line }) })
      }
      if (spec.counted.includes(c)) out.sources.push({ file: label, callee: c, line })
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
}
process.stdout.write(JSON.stringify(out))
`
const CLOCK_SCANS = new Map<string, ClockScan>()
/** Runs the scan with `spec` over `dirs` (src/ when none), from the repository root — its TypeScript parser is the checkout's. */
function clockScan(spec: ClockScanSpec, ...dirs: string[]): ClockScan {
  const arg = JSON.stringify(spec)
  const cacheKey = [arg, ...dirs].join('\u0000')
  const hit = CLOCK_SCANS.get(cacheKey)
  if (hit) return hit
  const r = spawnSync(process.execPath, ['-e', CLOCK_SCAN, arg, ...dirs], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  assert.equal(r.status, 0, `the clock scan failed:\n${r.stderr}`)
  const scan = JSON.parse(r.stdout) as ClockScan
  CLOCK_SCANS.set(cacheKey, scan)
  return scan
}
/** 1.13 B5 rule 3: the reset-clock scan. */
const resetClockScan = (...dirs: string[]): ClockScan => clockScan(RESET_CLOCK_SPEC, ...dirs)
/** 1.14 B2 rule 1: the clock-stamp scan. */
const clockStampScan = (...dirs: string[]): ClockScan => clockScan(CLOCK_STAMP_SPEC, ...dirs)
/**
 * 1.14 A4 rule 9: the project label — `projectLabel` is its one source (a "clock" of the scan: a value that reaches a slot);
 * no field is followed (PROJECT_LABEL_FIELDS).
 */
const PROJECT_LABEL_SPEC: ClockScanSpec = {
  sources: { projectLabel: 'clock' }, counted: ['projectLabel'], follow: PROJECT_LABEL_FIELDS.filter(([, f]) => f).map(([n]) => n), params: true,
}
const projectLabelScan = (...dirs: string[]): ClockScan => clockScan(PROJECT_LABEL_SPEC, ...dirs)
/** The scan's slots, `key\u0000{n}`, sorted and each once. */
const slotsOf = (scan: ClockScan): string[] => [...new Set(scan.found.map((f) => `${f.key}\u0000${f.ph}`))].sort()

test('RESET_CLOCK_KEYS: every key a t() key that holds its placeholder, and exactly the slots a reset clock reaches — found by a scan of every t() call of src/ and tr() call of the page, the exceptions each with its reason, the two functions\' calls pinned (1.13 B5 rules 1, 3)', () => {
  const s = src()
  const listed = RESET_CLOCK_KEYS.map(([k, ph]) => `${k}\u0000${ph}`)
  assert.equal(new Set(listed).size, listed.length, 'a slot stands twice in RESET_CLOCK_KEYS')
  for (const [key, ph] of [...RESET_CLOCK_KEYS, ...RESET_CLOCK_EXCEPTED.map(([k, p]) => [k, p] as const)]) {
    assert.ok(s.keys.includes(key), `${J(key)} is no t() key of src/ (any more)`)
    assert.ok(/^\{\d\}$/.test(ph) && key.includes(ph), `${J(key)} does not hold ${ph}`)
  }
  // 1.14 P2 (pinned and changed: [9, 8, 1] → [11, 10, 1] — B1 rule 3: the explanation's two "until the reset at {1}" keys).
  // 1.15 P2 (pinned and changed: [11, 10, 1] → [13, 12, 1] — A1 rule 2: the measuring line's two keys with the clock).
  assert.deepEqual([RESET_CLOCK_KEYS.length, new Set(RESET_CLOCK_KEYS.map(([k]) => k)).size, RESET_CLOCK_EXCEPTED.length], [13, 12, 1])
  assert.ok(RESET_CLOCK_KEYS_1_14.every((k) => RESET_CLOCK_KEYS.some(([key]) => key === k)), 'a key of 1.14 is not in RESET_CLOCK_KEYS')
  assert.ok(RESET_CLOCK_KEYS_1_15.every((k) => RESET_CLOCK_KEYS.some(([key]) => key === k)), 'a key of 1.15 is not in RESET_CLOCK_KEYS')
  for (const [key, , why] of RESET_CLOCK_EXCEPTED) assert.ok(why.length > 20 && !listed.some((x) => x.startsWith(`${key}\u0000`)), `${J(key)}: no reason, or listed too`)
  const scan = resetClockScan()
  assert.ok(scan.calls.t >= 1000 && scan.calls.tr >= 300, `the scan read ${scan.calls.t} t() and ${scan.calls.tr} tr() calls`)
  // The scan and the lists: the listed slots and the excepted ones, no more, no less.
  assert.deepEqual(slotsOf(scan), [...listed, ...RESET_CLOCK_EXCEPTED.map(([k, ph]) => `${k}\u0000${ph}`)].sort())
  // The fields the view model carries a clock in, and where the two functions are called. 1.14 P2 (pinned and changed:
  // ['resetAbsolute'] → with `resetClock`, the explanation input's formatter — a function field, B1 rule 3).
  assert.deepEqual(scan.fields, ['resetAbsolute', 'resetClock'])
  const counts = new Map<string, number>()
  for (const x of scan.sources) counts.set(`${x.file} ${x.callee}`, (counts.get(`${x.file} ${x.callee}`) ?? 0) + 1)
  assert.deepEqual([...counts.entries()].sort(), RESET_CLOCK_SOURCES.map(([f, c, n]): [string, number] => [`${f} ${c}`, n]).sort())
  // The German writes „um" before these slots today (1.12; P6 turns it into the label form — B5 rule 2).
  const german = readTable(join(ROOT, 'l10n', 'bundle.l10n.de.json'))
  for (const [key] of RESET_CLOCK_KEYS) assert.equal(typeof german[key], 'string', `${J(key)}: no German`)
})

/**
 * 1.13 B5 rule 2 (P6, §7a Q18): the German values of RESET_CLOCK_KEYS that write „um" before their slot — a preposition
 * that takes a clock hour only, while the slot may hold „Mo 06:00" — each named with its key and placeholder. 1.14 B2
 * rule 5 (P2): 1.13's germanResetClockProblems over both lists — CLOCK_STAMP_KEYS' slots may hold „2026-09-26 14:20".
 */
function germanClockProblems(bundle: Record<string, string>): string[] {
  return [...RESET_CLOCK_KEYS, ...CLOCK_STAMP_KEYS]
    .filter(([key, ph]) => typeof bundle[key] === 'string' && new RegExp(`(?<!\\p{L})um\\s+${reEsc(ph)}`, 'u').test(bundle[key]))
    .map(([key, ph]) => `de: ${J(key)} writes „um ${ph}": ${J(bundle[key])}`)
}

// 1.14 P2 (pinned and changed: germanResetClockProblems → germanClockProblems, over RESET_CLOCK_KEYS and CLOCK_STAMP_KEYS —
// B2 rule 5; the list of slots gains 1.14's two explanation keys with their brackets — B1 rule 4).
test('the German reset clock: no German value of a RESET_CLOCK_KEYS key writes „um" before its slot — the label form „Reset: {0}" (and „leer: {3} — vor dem Reset ({4})", „bis zum Reset ({1})") —, the bar two days before its reset reads „· Reset: Mo 06:00", and one „Reset um {0}" back is caught (1.13 B5 rules 2–3, §7a Q18; 1.14 B1 rule 4)', () => {
  const german = readTable(join(ROOT, 'l10n', 'bundle.l10n.de.json'))
  assert.deepEqual(germanClockProblems(german), [])
  // Every slot's German as 1.13 writes it — the label form where 1.12 wrote „um", the two formatReset keys unchanged —,
  // and 1.14's two explanation keys with the brackets where 1.13 wrote „bis zum Reset um {1}".
  assert.deepEqual(RESET_CLOCK_KEYS.map(([key, ph]) => [key, ph, german[key]]), [
    ['resets at {0}', '{0}', 'Reset: {0}'],
    ['resets at {0} (in {1})', '{0}', 'Reset: {0} (in {1})'],
    ['{0} (in {1})', '{0}', '{0} (in {1})'],
    ['{0} (reset due)', '{0}', '{0} (Reset fällig)'],
    ['reset at {0}', '{0}', 'Reset: {0}'],
    ['{0}, {1} window: {2} used — resets at {3}.', '{3}', '{0}, Fenster {1}: {2} verbraucht — Reset: {3}.'],
    ['{0}, {1} window: exhausted — resets at {2}.', '{2}', '{0}, Fenster {1}: erschöpft — Reset: {2}.'],
    ['{0}, {1} window: {2} used, runs out at {3} — before it resets at {4}.', '{3}', '{0}, Fenster {1}: {2} verbraucht, leer: {3} — vor dem Reset ({4}).'],
    ['{0}, {1} window: {2} used, runs out at {3} — before it resets at {4}.', '{4}', '{0}, Fenster {1}: {2} verbraucht, leer: {3} — vor dem Reset ({4}).'],
    ['{0} % used — over the limit until the reset at {1}.', '{1}', '{0} % verbraucht — über dem Limit bis zum Reset ({1}).'],
    ['{0} % used — exhausted until the reset at {1}.', '{1}', '{0} % verbraucht — erschöpft bis zum Reset ({1}).'],
    // 1.15 P2 (pinned and changed: the measuring line's two keys, their German brackets since 1.4 unchanged — A1 rule 3).
    ['Measuring until {0} % of the window has passed ({1}); no verdict before that unless usage exceeds {2} %.', '{1}', 'Messung läuft, bis {0} % des Fensters vergangen sind ({1}); vorher kein Urteil, außer der Verbrauch übersteigt {2} %.'],
    ['Measuring until {0} % of the window has passed ({1}); no verdict before that.', '{1}', 'Messung läuft, bis {0} % des Fensters vergangen sind ({1}); vorher kein Urteil.'],
  ])
  // Keys outside the list keep their „um" — a clock of today, never a weekday.
  assert.equal(german['This channel works: Token Pace can reach it. Sent at {0}.'], 'Dieser Kanal funktioniert: Token Pace erreicht ihn. Gesendet um {0}.')
  assert.equal(german['{0}, {1} window: reset at {2} — {3} used in the new window.'], '{0}, Fenster {1}: Reset um {2} — im neuen Fenster {3} verbraucht.')
  // The mutation: one „Reset um {0}" back, and the n=73 slots' „um" back — each caught, by key and slot.
  assert.deepEqual(germanClockProblems({ ...german, 'resets at {0}': 'Reset um {0}' }), ['de: "resets at {0}" writes „um {0}": "Reset um {0}"'])
  const n73 = '{0}, {1} window: {2} used, runs out at {3} — before it resets at {4}.'
  assert.equal(germanClockProblems({ ...german, [n73]: '{0}, Fenster {1}: {2} verbraucht, leer um {3} — vor dem Reset um {4}.' }).length, 2)
  // 1.14 B1: 1.13's „bis zum Reset um {1}" back is caught too.
  const exhausted = '{0} % used — exhausted until the reset at {1}.'
  assert.deepEqual(germanClockProblems({ ...german, [exhausted]: '{0} % verbraucht — erschöpft bis zum Reset um {1}.' }),
    [`de: ${J(exhausted)} writes „um {1}": "{0} % verbraucht — erschöpft bis zum Reset um {1}."`])
  // The bar, two days before its reset (BAR_FIXTURE.weekdayAt: Saturday 06:00, the reset Monday 06:00), in German.
  const absolute: BarVariant = { settings: { ...NO_BAR, 'tokenPace.resetFormat': 'absolute' }, at: BAR_FIXTURE.weekdayAt }
  const both: BarVariant = { settings: { ...NO_BAR, 'tokenPace.resetFormat': 'both' }, at: BAR_FIXTURE.weekdayAt }
  const barIn = (bundle: Record<string, string>, v: BarVariant): string[] => {
    try {
      setBundle(bundle)
      setLocale('de')
      setLang('de')
      return barTexts(v)
    } finally {
      pristine()
    }
  }
  // (▲: two days before the reset a quarter spent is ahead of pace — the fixture's own verdict.)
  assert.ok(barIn(german, absolute).includes('CC 5h 25% ▲ · Reset: Mo 06:00'), J(barIn(german, absolute)))
  assert.ok(barIn(german, absolute).includes('· Reset: Mo 06:00'))
  assert.ok(barIn(german, both).includes('CC 5h 25% ▲ · Reset: Mo 06:00 (in 2d)'), J(barIn(german, both)))
  assert.equal(barIn(german, absolute).some((x) => /(?<!\p{L})um(?!\p{L})/u.test(x)), false)
  // The mutation on the bar: „Reset um {0}" back prints „Reset um Mo 06:00" — the German the label form exists against.
  assert.ok(barIn({ ...german, 'resets at {0}': 'Reset um {0}' }, absolute).includes('CC 5h 25% ▲ · Reset um Mo 06:00'))
})

test('RESET_CLOCK_KEYS\' scan follows a clock through a variable, a local function, a field, a wrapper and a template, stops at a t() call and at formatReset\'s relative form — and a new t(…, resetClock(…)) call beside src/ is a slot the list lacks (1.13 B5 rule 3\'s mutation)', () => {
  const dir = tempDir()
  mkdirSync(join(dir, 'x'), { recursive: true })
  writeFileSync(join(dir, 'x', 'host.ts'), [
    "import { t } from './i18n'",
    "import { formatReset, resetClock } from './time'",
    'declare const cfg: never; declare const esc: (s: string) => string',
    "export const direct = (): string => t('Direct {0}', resetClock(1, 2, cfg))",
    "export function viaVar(): string { const c = resetClock(1, 2, cfg); return t('Var {0} and {1}', 5, c) }",
    "export function viaFn(): string { const f = (x: number): string => formatReset(x, 1, 'both', cfg); return t('Fn {0}', f(1)) }",
    "export const made = { at: formatReset(1, 2, 'absolute', cfg), rel: formatReset(1, 2, 'relative', cfg) }",
    "export const viaField = (o: typeof made): string => t('Field {0} rel {1}', o.at, o.rel)",
    "export const wrapped = (): string => t('Wrapped {0}', esc(resetClock(1, 2, cfg)))",
    "export const template = (): string => t('Template {0}', `~${resetClock(1, 2, cfg)}`)",
    "export const barrier = (): string => t('Outer {0}', t('Inner {0}', resetClock(1, 2, cfg)))",
    "export const countdown = (): string => t('Countdown {0}', formatReset(1, 2, 'relative', cfg))",
    "export const lineOf = (): string => { const line = `${resetClock(1, 2, cfg)} · x`; return t('Line {0}', line) }",
    // 1.14 B1 rule 3: a field that holds a function returning a clock (the explanation input's resetClock) — its call is one.
    "export const input = { clock: (x: number): string => resetClock(x, 2, cfg), today: (x: number): string => String(x) }",
    "export const viaFnField = (i: typeof input): string => t('FnField {0} today {1}', i.clock(1), i.today(2))",
  ].join('\n'))
  writeFileSync(join(dir, 'x', 'page.ts'), [
    'declare const resetClock: (a: number) => string',
    'function tr(key: string, ...args: string[]): string { return key + args.join() }',
    "export const onPage = (): string => tr('Page {0}', resetClock(1))",
  ].join('\n'))
  const scan = resetClockScan(join(dir, 'x'))
  // 1.14 P2 (pinned and changed: the function field's slot and `clock` among the fields — B1 rule 3).
  assert.deepEqual(slotsOf(scan), ['Direct {0}\u0000{0}', 'Field {0} rel {1}\u0000{0}', 'Fn {0}\u0000{0}', 'FnField {0} today {1}\u0000{0}', 'Inner {0}\u0000{0}',
    'Page {0}\u0000{0}', 'Template {0}\u0000{0}', 'Var {0} and {1}\u0000{1}', 'Wrapped {0}\u0000{0}'])
  assert.deepEqual(scan.fields, ['at', 'clock'])
  // The mutation: src/ as it is, and one more call beside it — the scan finds a slot RESET_CLOCK_KEYS does not list.
  const listed = [...RESET_CLOCK_KEYS, ...RESET_CLOCK_EXCEPTED.map(([k, ph]) => [k, ph] as const)].map(([k, ph]) => `${k}\u0000${ph}`).sort()
  const more = tempDir()
  writeFileSync(join(more, 'mutation.ts'), "import { t } from './i18n'\nimport { resetClock } from './time'\ndeclare const cfg: never\nexport const m = (): string => t('Quota back at {0}', resetClock(1, 2, cfg))\n")
  const mutated = resetClockScan(join(ROOT, 'src'), more)
  assert.deepEqual(slotsOf(mutated).filter((x) => !listed.includes(x)), ['Quota back at {0}\u0000{0}'])
  assert.deepEqual(slotsOf(resetClockScan(join(ROOT, 'src'))), listed)
})

test('CLOCK_STAMP_KEYS: every key a t() or tr() key that holds its placeholder, and exactly the slots a clock stamp reaches — found by the clock scan with the stamp\'s spec over every t() call of src/ and tr() call of the page, the fields followed or named, clockStamp\'s and stamp\'s calls pinned (1.14 B2 rules 1, 5)', () => {
  const s = src()
  const listed = CLOCK_STAMP_KEYS.map(([k, ph]) => `${k}\u0000${ph}`)
  assert.equal(new Set(listed).size, listed.length, 'a slot stands twice in CLOCK_STAMP_KEYS')
  for (const [key, ph] of [...CLOCK_STAMP_KEYS, ...CLOCK_STAMP_EXCEPTED.map(([k, p]) => [k, p] as const)]) {
    assert.ok(s.keys.includes(key), `${J(key)} is no t() key of src/ (any more)`)
    assert.ok(/^\{\d\}$/.test(ph) && key.includes(ph), `${J(key)} does not hold ${ph}`)
  }
  // 1.14 P1: 36 slots in 34 keys, none excepted. 1.14 P2 (pinned and changed: [36, 34, 0] → [37, 35, 0] — B1 rule 2,
  // §7a Q8: the passed reset's key). 1.14 P5 (pinned and changed: [37, 35, 0] → [38, 36, 0] — A4 rule 10: the Quick Pick's
  // "Last activity: {0}"). 1.15 P2 (pinned and changed: [38, 36, 0] → [41, 39, 0] — A2 rule 3: the prompt cache's two
  // expiry keys and the local estimate's first counted hour).
  assert.deepEqual([CLOCK_STAMP_KEYS.length, new Set(CLOCK_STAMP_KEYS.map(([k]) => k)).size, CLOCK_STAMP_EXCEPTED.length], [41, 39, 0])
  assert.ok(CLOCK_STAMP_KEYS_1_15.every((k) => CLOCK_STAMP_KEYS.some(([key]) => key === k)), 'a key of 1.15 is not in CLOCK_STAMP_KEYS')
  for (const [key, , why] of CLOCK_STAMP_EXCEPTED) assert.ok(why.length > 20 && !listed.some((x) => x.startsWith(`${key}\u0000`)), `${J(key)}: no reason, or listed too`)
  const fields = CLOCK_STAMP_FIELDS.map(([f]) => f)
  assert.equal(new Set(fields).size, fields.length, 'a field stands twice in CLOCK_STAMP_FIELDS')
  for (const [field, , why] of CLOCK_STAMP_FIELDS) assert.ok(why.length > 20, `${field}: no reason`)
  const scan = clockStampScan()
  assert.ok(scan.calls.t >= 1000 && scan.calls.tr >= 300, `the scan read ${scan.calls.t} t() and ${scan.calls.tr} tr() calls`)
  // The scan and the lists: the listed slots and the excepted ones, no more, no less.
  assert.deepEqual(slotsOf(scan), [...listed, ...CLOCK_STAMP_EXCEPTED.map(([k, ph]) => `${k}\u0000${ph}`)].sort())
  // Every field a stamp is written into: the followed ones followed, the others named with where their value goes.
  assert.deepEqual(scan.fields, CLOCK_STAMP_FIELDS.filter(([, f]) => f).map(([n]) => n).sort())
  assert.deepEqual(Object.keys(scan.unfollowed), CLOCK_STAMP_FIELDS.filter(([, f]) => !f).map(([n]) => n).sort())
  assert.ok(scan.unfollowed.start.length === 1 && scan.unfollowed.start[0].startsWith('src/stats.ts:'), J(scan.unfollowed.start))
  assert.ok(scan.unfollowed.value.length >= 3 && scan.unfollowed.value.every((x) => x.startsWith('src/agentTreeBuild.ts:')), J(scan.unfollowed.value))
  // Where clockStamp and the tree's wrapper are called.
  const counts = new Map<string, number>()
  for (const x of scan.sources) counts.set(`${x.file} ${x.callee}`, (counts.get(`${x.file} ${x.callee}`) ?? 0) + 1)
  assert.deepEqual([...counts.entries()].sort(), CLOCK_STAMP_SOURCES.map(([f, c, n]): [string, number] => [`${f} ${c}`, n]).sort())
  // The two lists are apart: a slot is a reset clock or a clock stamp, never both.
  const resets = new Set(RESET_CLOCK_KEYS.map(([k, ph]) => `${k}\u0000${ph}`))
  assert.deepEqual(listed.filter((x) => resets.has(x)), [])
  // The German: every listed key has one. 1.14 P2 (pinned and changed: 24 slots with „um" before them → 0 — B2 rule 3;
  // the German test below holds each value).
  const german = readTable(join(ROOT, 'l10n', 'bundle.l10n.de.json'))
  for (const [key] of CLOCK_STAMP_KEYS) assert.equal(typeof german[key], 'string', `${J(key)}: no German`)
  const um = CLOCK_STAMP_KEYS.filter(([key, ph]) => new RegExp(`(?<!\\p{L})um\\s+${reEsc(ph)}`, 'u').test(german[key]))
  assert.equal(um.length, 0, J(um))
})

test('the German clock stamps: no German value of a CLOCK_STAMP_KEYS key writes „um" before its slot — a label („letzte Anfrage: {0}", „zuletzt: {1}") or brackets („abgelehnt ({0})", „aufgezeichnet ({0})", „Letzter Versuch ({0}) fehlgeschlagen") where 1.13 wrote „um" —, the slots that read with a date („seit {0}", „nach {0}", „Start {1}") unchanged, and one „um {0}" back is caught (1.14 B2 rules 3, 5)', () => {
  const german = readTable(join(ROOT, 'l10n', 'bundle.l10n.de.json'))
  assert.deepEqual(germanClockProblems(german), [])
  // Every slot's German as 1.14 writes it (24 slots of 1.13 wrote „um" before it: B2 rule 3).
  assert.deepEqual(CLOCK_STAMP_KEYS.map(([key, ph]) => [key, ph, german[key]]), [
    ['rejected at {0}', '{0}', 'abgelehnt ({0})'],
    ['rejected at {0} — {1}', '{0}', 'abgelehnt ({0}) — {1}'],
    ['Stopped — the parent recorded ‘{0}’ at {1}.', '{1}', 'Gestoppt — der Elternprozess hat ‚{0}‘ aufgezeichnet ({1}).'],
    ['Failed — the parent recorded the failure at {0}.', '{0}', 'Fehlgeschlagen — der Elternprozess hat den Fehlschlag aufgezeichnet ({0}).'],
    ['Completed — the parent recorded the result at {0}.', '{0}', 'Fertig — der Elternprozess hat das Ergebnis aufgezeichnet ({0}).'],
    ['Running — inferred: the transcript changed {0}, after an outcome was recorded at {1}.', '{1}', 'Läuft — abgeleitet: Das Transkript hat sich {0} geändert, nachdem ein Ausgang aufgezeichnet wurde ({1}).'],
    ['Unknown — inferred: the transcript went on after an outcome was recorded at {0}, and has been silent since {1}.', '{0}', 'Unbekannt — abgeleitet: Das Transkript wurde weitergeschrieben, nachdem ein Ausgang aufgezeichnet wurde ({0}), und hat sich seit {1} nicht mehr geändert.'],
    ['Unknown — inferred: the transcript went on after an outcome was recorded at {0}, and has been silent since {1}.', '{1}', 'Unbekannt — abgeleitet: Das Transkript wurde weitergeschrieben, nachdem ein Ausgang aufgezeichnet wurde ({0}), und hat sich seit {1} nicht mehr geändert.'],
    ['Unknown — inferred: no result was recorded; the last request, at {0}, was rejected.', '{0}', 'Unbekannt — abgeleitet: Es wurde kein Ergebnis aufgezeichnet; die letzte Anfrage ({0}) wurde abgelehnt.'],
    ['Unknown — inferred: no result was recorded; the last request, at {0}, was rejected — {1}.', '{0}', 'Unbekannt — abgeleitet: Es wurde kein Ergebnis aufgezeichnet; die letzte Anfrage ({0}) wurde abgelehnt — {1}.'],
    ['Unknown — inferred: no result was recorded and the transcript has been silent since {0}, after a {1} call; the agent may have been stopped.', '{0}', 'Unbekannt — abgeleitet: Es wurde kein Ergebnis aufgezeichnet, und das Transkript hat sich seit einem {1}-Aufruf ({0}) nicht mehr geändert; der Agent wurde möglicherweise abgebrochen.'],
    ['Unknown — inferred: no result was recorded and the transcript has been silent since {0}; the agent may have been stopped.', '{0}', 'Unbekannt — abgeleitet: Es wurde kein Ergebnis aufgezeichnet, und das Transkript hat sich seit {0} nicht mehr geändert; der Agent wurde möglicherweise abgebrochen.'],
    ['Unknown — inferred: the parent recorded the launch at {0} but no result, and the agent\'s transcript was never seen; the agent may have been stopped.', '{0}', 'Unbekannt — abgeleitet: Der Elternprozess hat den Start aufgezeichnet ({0}), aber kein Ergebnis, und das Transkript des Agenten wurde nie gesehen; der Agent wurde möglicherweise abgebrochen.'],
    ['Idle — inferred: the session transcript has been silent since {0}.', '{0}', 'Ruht — abgeleitet: Das Sitzungstranskript hat sich seit {0} nicht mehr geändert.'],
    ['Stopped — the parent recorded ‘{0}’ for this run at {1}.', '{1}', 'Gestoppt — der Elternprozess hat für diesen Lauf ‚{0}‘ aufgezeichnet ({1}).'],
    ['Failed — the parent recorded the failure of this run at {0}.', '{0}', 'Fehlgeschlagen — der Elternprozess hat den Fehlschlag dieses Laufs aufgezeichnet ({0}).'],
    ['Completed — the parent recorded the end of this run at {0}.', '{0}', 'Fertig — der Elternprozess hat das Ende dieses Laufs aufgezeichnet ({0}).'],
    ['Unknown — inferred: the parent launched this run at {0}, but no agent of it was ever seen.', '{0}', 'Unbekannt — abgeleitet: Der Elternprozess hat diesen Lauf gestartet ({0}), aber keiner seiner Agenten wurde je gesehen.'],
    ['Running — inferred: an agent of this run wrote on after the parent recorded its end at {0}.', '{0}', 'Läuft — abgeleitet: Ein Agent dieses Laufs schrieb weiter, nachdem der Elternprozess das Ende des Laufs aufgezeichnet hatte ({0}).'],
    ['{0} · started {1} · {2} agents · {3} tokens · {4} tool calls · {5} · default model {6}', '{1}', '{0} · Start {1} · {2} Agenten · {3} Token · {4} Tool-Aufrufe · {5} · Standardmodell {6}'],
    ['The agent hook reported at {0}: waiting for approval.', '{0}', 'Der Agent-Hook meldete ({0}): wartet auf Freigabe.'],
    ['The agent hook reported at {0}: waiting for input.', '{0}', 'Der Agent-Hook meldete ({0}): wartet auf Eingabe.'],
    ['{0} at {1}', '{1}', '{0} ({1})'],
    ['{0} · last at {1} (manual, {2} → {3})', '{1}', '{0} · zuletzt: {1} (manuell, {2} → {3})'],
    ['{0} · last at {1} (auto, {2} → {3})', '{1}', '{0} · zuletzt: {1} (automatisch, {2} → {3})'],
    ['{0} · last at {1} (–, {2} → {3})', '{1}', '{0} · zuletzt: {1} (–, {2} → {3})'],
    ['{0} · prompt cache cold since {1} (1 h TTL)', '{1}', '{0} · Prompt-Cache kalt seit {1} (1 h TTL)'],
    ['{0} · prompt cache cold since ~{1} (1 h TTL, estimated from the transcript)', '{1}', '{0} · Prompt-Cache kalt seit ~{1} (1 h TTL, geschätzt aus dem Transkript)'],
    ['A cold start after {0} re-writes {1} tokens instead of reading them from the cache.', '{0}', 'Ein Kaltstart nach {0} schreibt {1} Token neu, statt sie aus dem Cache zu lesen.'],
    ['A cold start after {0} re-writes {1} tokens at the 1 h write rate ({2}× input, {3}) instead of reading them from the cache ({4}× input, {5}).', '{0}', 'Ein Kaltstart nach {0} schreibt {1} Token zum 1-h-Schreibpreis neu ({2}× Eingabe, {3}), statt sie aus dem Cache zu lesen ({4}× Eingabe, {5}).'],
    ['A cold start after {0} re-writes {1} tokens at the 1 h write rate ({2}× input) instead of reading them from the cache ({3}× input).', '{0}', 'Ein Kaltstart nach {0} schreibt {1} Token zum 1-h-Schreibpreis neu ({2}× Eingabe), statt sie aus dem Cache zu lesen ({3}× Eingabe).'],
    ['Codex prompt cache · last request at {0} · OpenAI keeps a cached prompt prefix at least 30 minutes after its last use for GPT-5.6 and later — ~until {1}, perhaps longer.', '{0}', 'Codex-Prompt-Cache · letzte Anfrage: {0} · OpenAI hält einen zwischengespeicherten Prompt-Anfang bei GPT-5.6 und neuer mindestens 30 Minuten nach der letzten Nutzung — ~bis {1}, womöglich länger.'],
    ['Codex prompt cache · last request at {0} · OpenAI keeps a cached prompt prefix at least 30 minutes after its last use for GPT-5.6 and later — ~until {1}, perhaps longer.', '{1}', 'Codex-Prompt-Cache · letzte Anfrage: {0} · OpenAI hält einen zwischengespeicherten Prompt-Anfang bei GPT-5.6 und neuer mindestens 30 Minuten nach der letzten Nutzung — ~bis {1}, womöglich länger.'],
    ['Last attempt at {0} failed: {1}', '{0}', 'Letzter Versuch ({0}) fehlgeschlagen: {1}'],
    ['silent since {0}', '{0}', 'still seit {0}'],
    ['since {0}', '{0}', 'seit {0}'],
    ['The stated reset ({0}) has passed and no reading since has caught up: the {1} % belongs to the window before it, so the bar stays neutral until a newer reading arrives.', '{0}', 'Der angegebene Reset ({0}) ist vorbei und kein Messwert seither hat aufgeholt: Die {1} % gehören zum Fenster davor, daher bleibt der Balken neutral, bis ein neuerer Messwert eintrifft.'],
    // 1.14 P5 (pinned and changed: the Quick Pick's project row, the label form).
    ['Last activity: {0}', '{0}', 'Letzte Aktivität: {0}'],
    // 1.15 P2 (pinned and changed: the prompt cache's expiry and the local estimate's first hour, the label form where 1.14
    // wrote „abgelaufen um {0}" and „erstmals gezählt um {2}" — A2 rule 4).
    ['prompt cache · expired at {0} (last reading)', '{0}', 'Prompt-Cache · abgelaufen: {0} (letzter Messwert)'],
    ['prompt cache · expired at {0} (last reading) · hit ratio {1}', '{0}', 'Prompt-Cache · abgelaufen: {0} (letzter Messwert) · Trefferquote {1}'],
    ['Local estimate — {0} tokens in the last {1} h, first counted at {2}. Not the provider’s window; no limit is known.', '{2}', 'Lokale Schätzung — {0} Token in den letzten {1} h, erstmals gezählt: {2}. Nicht das Fenster des Anbieters; es ist kein Limit bekannt.'],
  ])
  // A clock of today keeps its „um" — never a date in the slot: the turn's end, the test message's sending.
  assert.equal(german['{0} finished a turn at {1}, after at least {2}.'], '{0} hat um {1} einen Turn beendet, nach mindestens {2}.')
  assert.equal(german['This channel works: Token Pace can reach it. Sent at {0}.'], 'Dieser Kanal funktioniert: Token Pace erreicht ihn. Gesendet um {0}.')
  // The mutation: one „um {0}" back, a clock stamp's and a second slot of a key with two, each caught by key and slot.
  assert.deepEqual(germanClockProblems({ ...german, 'rejected at {0}': 'abgelehnt um {0}' }), ['de: "rejected at {0}" writes „um {0}": "abgelehnt um {0}"'])
  const two = 'Unknown — inferred: the transcript went on after an outcome was recorded at {0}, and has been silent since {1}.'
  assert.equal(germanClockProblems({ ...german, [two]: 'Unbekannt — abgeleitet: Das Transkript wurde weitergeschrieben, nachdem um {0} ein Ausgang aufgezeichnet wurde, und hat sich um {1} nicht mehr geändert.' }).length, 2)
  const passed = 'The stated reset ({0}) has passed and no reading since has caught up: the {1} % belongs to the window before it, so the bar stays neutral until a newer reading arrives.'
  assert.equal(germanClockProblems({ ...german, [passed]: 'Der angegebene Reset um {0} ist vorbei.' }).length, 1)
  // 1.15 A2 rule 4: 1.14's „abgelaufen um {0}" and „erstmals gezählt um {2}" back — each caught by key and slot.
  const expired = 'prompt cache · expired at {0} (last reading)'
  assert.deepEqual(germanClockProblems({ ...german, [expired]: 'Prompt-Cache · abgelaufen um {0} (letzter Messwert)' }),
    [`de: ${J(expired)} writes „um {0}": "Prompt-Cache · abgelaufen um {0} (letzter Messwert)"`])
  const local = 'Local estimate — {0} tokens in the last {1} h, first counted at {2}. Not the provider’s window; no limit is known.'
  assert.equal(germanClockProblems({ ...german, [local]: 'Lokale Schätzung — {0} Token in den letzten {1} h, erstmals gezählt um {2}.' }).length, 1)
})

test('CLOCK_STAMP_KEYS\' scan follows a stamp through a wrapper function, a function\'s parameter, a function passed as an argument and a followed field, names a field it does not follow, and stops at formatTime, at a log line and at a wrapper\'s other calls — and a new t(…, clockStamp(…)) call beside src/ is a slot the list lacks (1.14 B2 rule 5\'s mutation)', () => {
  const dir = tempDir()
  mkdirSync(join(dir, 'x'), { recursive: true })
  writeFileSync(join(dir, 'x', 'host.ts'), [
    "import { t } from './i18n'",
    "import { clockStamp, formatTime } from './time'",
    'declare const cfg: never; declare const log: { info(s: string): void }',
    'function stamp(ms: number): string { return clockStamp(ms, 0, cfg) }',
    "export const direct = (): string => t('Direct {0}', stamp(1))",
    "function sentence(w: string, at: string): string { const when = at; return t('Param {0} at {1}', w, when) }",
    "export const viaParam = (): string => sentence('x', stamp(1))",
    "const or = <T>(v: T | null, f: (x: T) => string): string => (v === null ? '–' : f(v))",
    "export const viaArg = (v: number | null): string => t('Arg {0}', or(v, (x) => stamp(x)))",
    'export const made = { lastClock: stamp(1), start: stamp(2) }',
    "export const viaField = (o: typeof made): string => t('Field {0} and {1}', o.lastClock, o.start)",
    "export const today = (): string => t('Today {0}', formatTime(1))",
    'export const logged = (): void => log.info(`cache expires at ${clockStamp(1, 0, cfg)}`)',
    "function esc(x: string): string { return x.replace(/&/g, '&amp;') }",
    "export const escaped = (): string => t('Esc {0}', esc(stamp(1)))",
    "export const other = (): string => t('Other {0}', esc('x'))",
    // 1.14 B1 rule 2: the explanation input's `stamp`, a followed field that holds a function returning a stamp; `later`
    // is one the spec does not follow — named, not followed.
    "export const input = { stamp: (x: number): string => stamp(x), later: (x: number): string => clockStamp(x, 0, cfg) }",
    "export const viaFnField = (i: typeof input): string => t('FnField {0} later {1}', i.stamp(1), i.later(2))",
  ].join('\n'))
  const scan = clockStampScan(join(dir, 'x'))
  // 1.14 P2 (pinned and changed: the function field's slot, `stamp` among the fields, `later` among the unfollowed ones,
  // two more calls — B1 rule 2).
  assert.deepEqual(slotsOf(scan), ['Arg {0}\u0000{0}', 'Direct {0}\u0000{0}', 'Esc {0}\u0000{0}', 'Field {0} and {1}\u0000{0}', 'FnField {0} later {1}\u0000{0}',
    'Param {0} at {1}\u0000{1}'])
  assert.deepEqual(scan.fields, ['lastClock', 'stamp'])
  assert.deepEqual(Object.keys(scan.unfollowed), ['later', 'start'])
  assert.equal(scan.unfollowed.start.length, 1)
  assert.deepEqual(scan.sources.map((x) => x.callee).sort(), ['clockStamp', 'clockStamp', 'clockStamp', 'stamp', 'stamp', 'stamp', 'stamp', 'stamp', 'stamp', 'stamp'])
  // The reset-clock spec over the same file finds nothing: no reset clock in it.
  assert.deepEqual(slotsOf(resetClockScan(join(dir, 'x'))), [])
  // The mutation: src/ as it is, and one more call beside it — the scan finds a slot CLOCK_STAMP_KEYS does not list.
  const listed = [...CLOCK_STAMP_KEYS, ...CLOCK_STAMP_EXCEPTED.map(([k, ph]) => [k, ph] as const)].map(([k, ph]) => `${k}\u0000${ph}`).sort()
  const more = tempDir()
  writeFileSync(join(more, 'mutation.ts'), "import { t } from './i18n'\nimport { clockStamp } from './time'\ndeclare const cfg: never\nexport const m = (): string => t('Recorded at {0}', clockStamp(1, 2, cfg))\n")
  const mutated = clockStampScan(join(ROOT, 'src'), more)
  assert.deepEqual(slotsOf(mutated).filter((x) => !listed.includes(x)), ['Recorded at {0}\u0000{0}'])
  assert.deepEqual(slotsOf(clockStampScan(join(ROOT, 'src'))), listed)
})

test('the clock scan follows a stamp into an imported function\'s parameter — a function passed as an argument (promptCacheText\'s `stamp`) whose call is a stamp for a t() slot there, and a value — never into the function\'s returned value, and not a function that returns none (1.15 A2 rule 3)', () => {
  const dir = tempDir()
  mkdirSync(join(dir, 'y'), { recursive: true })
  writeFileSync(join(dir, 'y', 'lib.ts'), [
    "import { t } from './i18n'",
    "export function line(now: number, stamp: (ms: number) => string): string { const at = stamp(now); return t('Lib {0}', at) }",
    "export function plain(at: string, n: number): string { return t('Value {0} of {1}', at, n) }",
    'export function back(f: (ms: number) => string): string { return f(1) }',
    "export const arrow = (g: (ms: number) => string): string => t('Arrow {0}', g(2))",
    '',
  ].join('\n'))
  writeFileSync(join(dir, 'y', 'host.ts'), [
    "import { t } from './i18n'",
    "import { clockStamp, formatTime } from './time'",
    "import { arrow, back, line, plain as renamed } from './lib'",
    'declare const cfg: never',
    'export const a = (): string => line(1, (ms) => clockStamp(ms, 0, cfg))',
    'export const b = (): string => renamed(clockStamp(1, 0, cfg), 2)',
    'export const c = (): string => arrow((ms) => clockStamp(ms, 0, cfg))',
    'export const bound = (): string => back((ms) => clockStamp(ms, 0, cfg))',
    "export const d = (): string => t('Back {0}', back((ms) => formatTime(ms)))",
    "export const e = (): string => line(1, (ms) => formatTime(ms))",
    '',
  ].join('\n'))
  // Lib, Value and Arrow: the parameter holds a stamp. Back: `bound` passes `back` a stamp's function, yet `back`'s result
  // is no stamp of its own — `d`'s call with formatTime makes no slot (and `e`'s adds none beside `a`'s).
  assert.deepEqual(slotsOf(clockStampScan(join(dir, 'y'))), ['Arrow {0}\u0000{0}', 'Lib {0}\u0000{0}', 'Value {0} of {1}\u0000{0}'])
  // The reset-clock spec over the same files finds nothing: no reset clock in them.
  assert.deepEqual(slotsOf(resetClockScan(join(dir, 'y'))), [])
})

test('the brief\'s 1.13 sections: right to left — the isolates the code\'s, logical order, the arrows, the digits and %, names and code Latin, the quotation marks, ZWNJ, the native names; a new language, whole — ar, he, fa with their register, plurals and weekday words; your pending list — the language names, the count, L1–L4, the reset-clock slots with every key of RESET_CLOCK_KEYS (1.13 E1 rule 4, B5 rule 1)', () => {
  const brief = readFileSync(join(ROOT, 'l10n', 'TRANSLATING.md'), 'utf8')
  const flat = brief.replace(/\s+/g, ' ')
  const rtl = flat.indexOf('## 1.13: right to left')
  const whole = flat.indexOf('## 1.13: a new language, whole')
  const list = flat.indexOf('## 1.13: your pending list')
  const gates = flat.indexOf('## The gates')
  const names = flat.indexOf('## Session names and product names in placeholders (1.12)')
  assert.ok(names < rtl && rtl < whole && whole < list && list < gates, 'the brief lacks its three 1.13 sections after 1.12\'s, before the gates')
  const a = flat.slice(rtl, whole)
  for (const needed of [
    'The isolates are the code\'s, never the translation\'s.', 'Never write a direction mark', 'U+200E', 'U+200F', 'U+2066', 'U+2069', 'U+061C', '(T16)',
    'logical order', 'never in visual order', 'never reverse a Latin word',
    '`→` and `←` count as one mark', '(T4)', 'a range', '`Longest streak {0} days · {1} → {2}`', '`{1} ← {2}`', 'scroll sideways for the remaining columns →',
    'a chart\'s axis', 'the digits `0–9` only', '`٠–٩`', '`۰–۹`', '`%`', '`٪`', 'Latin inside the sentence',
    '`«…»`', '`"…"`', '`„…”`', 'ZWNJ', 'U+200C', '`\u0633\u0647\u200C\u0634\u0646\u0628\u0647`', 'presentation form', 'U+FB50', '`}0{`', '`{٠}`',
    '`العربية`', '`עברית`', '`فارسی`', 'U+06CC', 'FARSI YEH',
  ]) assert.ok(a.includes(needed), `the brief's "1.13: right to left" does not say: ${needed}`)
  const b = flat.slice(whole, list)
  for (const needed of [
    '`ar` العربية', '`he` עברית', '`fa` فارسی', 'the English at the frozen tip', 'the German as a second reference',
    'Another language\'s translation is not a source', 'not even Persian for Arabic',
    '[1.11: a new language, whole](#111-a-new-language-whole)', 'items 1 and 3–12',
    'Modern Standard Arabic', 'verbal nouns', 'حفظ', 'يمكن', 'masculine singular', 'the infinitive', 'לשמור', 'שמירה', 'יש ל', 'شما', 'ذخیره',
    'not verified against a style guide', 'zero/one/two/few/many/other', 'dual', 'the label form', '"الجلسات: {0}"', '"סשנים: {0}"', '"{0} جلسه"',
    'grapheme clusters', 'Intl\'s short forms', '`א׳`', '`ש׳`', '`ی د س چ پ ج ش`', '`ح ن ث ر خ ج س`',
    '`،`', '`؛`', '`؟`', '≤ 100 characters', 'copy what T15 prints', '`06:00 ص`', 'alert', 'notification', '"Always Allow"',
    'Not a native speaker: the translations are an AI agent\'s.', 'the arrows turned', 'out-test/bidi.test.js',
    'node scripts/nls-sources.mjs --check --strict <id>', 'test ! -e l10n/pending/<id>.json',
  ]) assert.ok(b.includes(needed), `the brief's "1.13: a new language, whole" does not say: ${needed}`)
  const c = flat.slice(list, gates)
  for (const needed of [
    'node scripts/l10n-rekey.mjs --start a09a405', 'the twenty-four languages beyond English and German', 'node scripts/l10n-rekey.mjs --print <id>',
    '`translate`', '`review`', '`Arabic`', '`Hebrew`', '`Persian`', 'nls-add', 'config.language.description', 'twenty-seven',
    'config.credentials.keychain.description', 'a VS Code window', 'config.notifications.telegram.description', 'a public Telegram channel',
    'the e-mail channel\'s setup hint', '`host`, `user`, `from` and `to` in backticks', 'config.codexAppServer.mode.description', 'the app-server ends',
    '**The reset-clock slots**', '`14:20`', '`Thu 14:20`', 'a label (`Reset: {0}`)', 'German *um*', 'Danish *kl.*', 'Ukrainian *о*', 'Greek *στις*',
    '`RESET_CLOCK_KEYS`', 'kept with their reasons', 'node scripts/nls-sources.mjs <id>', 'test ! -e l10n/pending/<id>.json',
    'stay open', 'Not a native speaker: the translations are an AI agent\'s.',
  ]) assert.ok(c.includes(needed), `the brief's "1.13: your pending list" does not say: ${needed}`)
  // Every reset-clock slot, whole, in backticks, with its placeholder.
  for (const [key, ph] of RESET_CLOCK_KEYS) assert.ok(c.includes(`\`${key}\` (${ph})`) || c.includes(`\`${key}\` (${ph} and`) || c.includes(`and ${ph})`) , `the brief does not name the slot ${ph} of ${J(key)}`)
  for (const [key] of RESET_CLOCK_KEYS) assert.ok(c.includes(`\`${key}\``), `the brief does not name the reset-clock key ${J(key)}`)
  // T16 in the rules' list, the arrow in T4's, NON_LATIN's three in T9's, and the T9 sentence on a key's field ids.
  // 1.13 P6 (pinned and changed: "(1.13: P6 empties this list with L3 — the key's ids in backticks" → the sentence P6
  // wrote in its place — §3 B3): FIELD_IDS_OF_A_KEY is empty, the brief names the ids as code and no longer the list.
  assert.ok(flat.includes('**T16 · Direction** (1.13)'), 'the brief does not describe T16')
  assert.ok(flat.includes('in a language written right to left (Arabic, Hebrew, Persian) `→` and `←` count as one mark (1.13)'))
  assert.ok(flat.includes('and from 1.13 on Arabic, Hebrew and Persian'))
  assert.ok(flat.includes('A key that names a setting\'s fields by their ids writes them as code (1.13): the e-mail channel\'s setup hint has `host`, `user`, `from` and `to` in backticks — keep each in its backticks as it is (T5), and T9 takes the code out before it compares; bare, the four are English words it catches.'))
  assert.equal(flat.includes('P6 empties this list'), false, 'the brief still announces P6')
  assert.equal(flat.includes('FIELD_IDS_OF_A_KEY'), false, 'the brief still names the retired list')
})

test('PROJECT_LABEL_KEYS: every key a t() key that holds its placeholder, and exactly the slots a project\'s label reaches — found by the clock scan with the label\'s spec over every t() call of src/ and tr() call of the page, and through the fields it is written into, each named; projectLabel\'s calls pinned; the German keeps the slot as a label; the brief names every key (1.14 A4 rule 9)', () => {
  const s = src()
  const listed = PROJECT_LABEL_KEYS.map(([k, ph]) => `${k}\u0000${ph}`)
  assert.equal(new Set(listed).size, listed.length, 'a slot stands twice in PROJECT_LABEL_KEYS')
  for (const [key, ph] of PROJECT_LABEL_KEYS) {
    assert.ok(s.keys.includes(key), `${J(key)} is no t() key of src/ (any more)`)
    assert.ok(/^\{\d\}$/.test(ph) && key.includes(ph), `${J(key)} does not hold ${ph}`)
  }
  assert.deepEqual([PROJECT_LABEL_KEYS.length, PROJECT_LABEL_BY_FIELD.length], [3, 2])
  const fields = PROJECT_LABEL_FIELDS.map(([f]) => f)
  assert.equal(new Set(fields).size, fields.length, 'a field stands twice in PROJECT_LABEL_FIELDS')
  for (const [field, , why] of PROJECT_LABEL_FIELDS) assert.ok(why.length > 20, `${field}: no reason`)
  const scan = projectLabelScan()
  assert.ok(scan.calls.t >= 1000 && scan.calls.tr >= 300, `the scan read ${scan.calls.t} t() and ${scan.calls.tr} tr() calls`)
  // The scan's slots and the ones reached through a named field: the list, no more, no less.
  const byField = PROJECT_LABEL_BY_FIELD.map(([k, ph]) => `${k}\u0000${ph}`)
  assert.deepEqual([...new Set([...slotsOf(scan), ...byField])].sort(), [...listed].sort())
  assert.deepEqual(slotsOf(scan).filter((x) => byField.includes(x)), [], 'a key the scan finds is named by a field too')
  for (const [key, ph, field, call, file] of PROJECT_LABEL_BY_FIELD) {
    assert.ok(fields.includes(field), `${J(key)}: ${field} is no field of PROJECT_LABEL_FIELDS`)
    assert.ok(readFileSync(join(ROOT, file), 'utf8').includes(call), `${file} no longer reads ${J(key)} ${ph} so: ${call}`)
  }
  // Every field a label is written into, each named with where its value goes.
  assert.deepEqual(scan.fields, PROJECT_LABEL_FIELDS.filter(([, f]) => f).map(([n]) => n).sort())
  assert.deepEqual(Object.keys(scan.unfollowed), PROJECT_LABEL_FIELDS.filter(([, f]) => !f).map(([n]) => n).sort())
  // Where projectLabel is called.
  const counts = new Map<string, number>()
  for (const x of scan.sources) counts.set(`${x.file} ${x.callee}`, (counts.get(`${x.file} ${x.callee}`) ?? 0) + 1)
  assert.deepEqual([...counts.entries()].sort(), PROJECT_LABEL_SOURCES.map(([f, c, n]): [string, number] => [`${f} ${c}`, n]).sort())
  // The German: the slot as a label, never inflected — the value holds the slot beside a colon or a bracket.
  const german = readTable(join(ROOT, 'l10n', 'bundle.l10n.de.json'))
  assert.deepEqual(PROJECT_LABEL_KEYS.map(([key]) => german[key]), ['Projekt {0}: {1}', 'Top-Projekt {0}: {1}', 'Projektfilter: {0}'])
  // The brief: the paragraph and every key, in backticks.
  const brief = readFileSync(join(ROOT, 'l10n', 'TRANSLATING.md'), 'utf8').replace(/\s+/g, ' ')
  const list = brief.slice(brief.indexOf('## 1.14: your pending list'), brief.indexOf('## 1.14: clock stamps'))
  for (const needed of [
    'the slot holds a folder\'s name as written (Latin letters, digits, `_ . : @ -`) or `p:8f31c0a4e2b1`',
    'write a form that reads with both (a label, a colon, brackets); never inflect it, never translate it', '`(no project)`', '`other projects`',
  ]) assert.ok(list.includes(needed), `the brief's project words do not say: ${needed}`)
  for (const [key, ph] of PROJECT_LABEL_KEYS) assert.ok(list.includes(`\`${key}\` (${ph})`), `the brief does not name the slot ${ph} of ${J(key)}`)
})

test('PROJECT_LABEL_KEYS\' scan finds a new t(…, projectLabel(…)) beside src/ as a slot the list lacks, and a label through a local variable and a function\'s parameter (1.14 A4 rule 9\'s mutation)', () => {
  const more = tempDir()
  writeFileSync(join(more, 'mutation.ts'), [
    "import { t } from './i18n'",
    "import { projectLabel } from './project'",
    "export const direct = (k: string): string => t('Folder {0}', projectLabel(k, {}, false))",
    "export function viaVar(k: string): string { const name = projectLabel(k, {}, false); return t('In {0} today', name) }",
    "function say(label: string): string { return t('Chosen: {0}', label) }",
    "export const viaParam = (k: string): string => say(projectLabel(k, {}, false))",
    '',
  ].join('\n'))
  const listed = PROJECT_LABEL_KEYS.map(([k, ph]) => `${k}\u0000${ph}`)
  const byField = PROJECT_LABEL_BY_FIELD.map(([k, ph]) => `${k}\u0000${ph}`)
  const mutated = projectLabelScan(join(ROOT, 'src'), more)
  assert.deepEqual(slotsOf(mutated).filter((x) => !listed.includes(x)),
    ['Chosen: {0}\u0000{0}', 'Folder {0}\u0000{0}', 'In {0} today\u0000{0}'])
  assert.deepEqual([...new Set([...slotsOf(projectLabelScan(join(ROOT, 'src'))), ...byField])].sort(), [...listed].sort())
})

test('the brief\'s 1.14 sections: your pending list — the ledger\'s start, the twenty-seven, the hard wraps, the project words, the list separator, the clock stamps, the reset in the explanation, the bar\'s sentences, the report; clock stamps — every key of CLOCK_STAMP_KEYS with its slot; hard wraps — T17\'s three kinds (1.14 E1 rule 4, B2 rule 2, B3 rule 1)', () => {
  const brief = readFileSync(join(ROOT, 'l10n', 'TRANSLATING.md'), 'utf8')
  const flat = brief.replace(/\s+/g, ' ')
  const list113 = flat.indexOf('## 1.13: your pending list')
  const list = flat.indexOf('## 1.14: your pending list')
  const stamps = flat.indexOf('## 1.14: clock stamps')
  const wraps = flat.indexOf('## 1.14: hard wraps are a rule now')
  const gates = flat.indexOf('## The gates')
  assert.ok(list113 >= 0 && list113 < list && list < stamps && stamps < wraps && wraps < gates, 'the brief lacks its three 1.14 sections after 1.13\'s, before the gates')
  const a = flat.slice(list, stamps)
  for (const needed of [
    'the twenty-seven languages beyond English and German', 'Arabic, Hebrew and Persian among them for the first time',
    'node scripts/l10n-rekey.mjs --start c036c7c', 'node scripts/l10n-rekey.mjs --print <id>', '`translate`', '`review`',
    '**The hard wraps**', 'the ledger\'s first nine entries', 'all in the `text` part', '[1.14: hard wraps are a rule now](#114-hard-wraps-are-a-rule-now)',
    'shorten the sentence, never the facts',
    '**The project words**', '`VS-Code_Tokens`', '`p:8f31c0a4e2b1`', 'never translated, inflected or declined', '`PROJECT_LABEL_KEYS`',
    '`projects ({0}) ▾`', '`models ({0}) ▾`',
    '**The list separator**', '`{0}, {1}`', 'Arabic and Persian `،`', 'Chinese and Japanese `、` or `,`', 'Never a direction mark',
    '**The clock stamps**', '[1.14: clock stamps](#114-clock-stamps)',
    '**The reset in the explanation**', '`{0} % used — over the limit until the reset at {1}.`', '`{0} % used — exhausted until the reset at {1}.`', '`Th 06:00`',
    '**The bar\'s sentences**', '`config.timeProgressStyle.description`', '`walkthrough.getStarted.readTheBar.description`', 'by reaching the marker',
    'translate anew', 'stay open', 'Not a native speaker: the translations are an AI agent\'s.', 'node scripts/nls-sources.mjs <id>',
    'test ! -e l10n/pending/<id>.json',
  ]) assert.ok(a.includes(needed), `the brief's "1.14: your pending list" does not say: ${needed}`)
  // 1.14 P2: the reset-clock keys of 1.14, each in backticks, and the passed reset's key sent to the clock stamps.
  for (const key of RESET_CLOCK_KEYS_1_14) assert.ok(a.includes(`\`${key}\``), `the brief's 1.14 list does not name the reset-clock key ${J(key)}`)
  for (const needed of ['„bis zum Reset ({1})"', '`The stated reset ({0}) has passed …`']) assert.ok(a.includes(needed), `the brief's "1.14: your pending list" does not say: ${needed}`)
  const b = flat.slice(stamps, wraps)
  for (const needed of [
    '`14:20`', '`2026-09-26 14:20`', 'The slot may hold `14:20` or `2026-09-26 14:20` — write a form that reads with both',
    'a label (`Recorded: {0}`), a colon or brackets', 'German *um*', 'Danish *kl.*', 'Ukrainian *о*', 'Greek *στις*',
    '`CLOCK_STAMP_KEYS`', '`clockStamp`', '`{0} finished a turn at {1}`', '„zuletzt: {1}"',
  ]) assert.ok(b.includes(needed), `the brief's "1.14: clock stamps" does not say: ${needed}`)
  // Every clock-stamp slot, whole, in backticks, with its placeholder.
  for (const [key, ph] of CLOCK_STAMP_KEYS) {
    assert.ok(b.includes(`\`${key}\` (${ph})`) || b.includes(`\`${key}\` (${ph} and`) || b.includes(`\`${key}\` ({0} and ${ph})`), `the brief does not name the slot ${ph} of ${J(key)}`)
  }
  const c = flat.slice(wraps, gates)
  assert.equal(HARD_WRAP_MAX, 100)
  for (const needed of [
    '**T17**', 'German included', '**hard-wrapped**', `each at most ${HARD_WRAP_MAX} characters`, 'grapheme clusters', '**paragraph**',
    'the Keychain paragraph, whose lines reach 236', 'a line break inside a paragraph', 'exempt while it is listed', 'at the join every value is held',
    'the two spaces before a bullet\'s following lines', 'never break inside a URL, a path, a placeholder or a backtick span',
  ]) assert.ok(c.includes(needed), `the brief's "1.14: hard wraps are a rule now" does not say: ${needed}`)
  // T17 in the rules' list.
  assert.ok(flat.includes('**T17 · Wraps** (1.14)'), 'the brief does not describe T17')
})

test('the brief\'s 1.15 section: your pending list — the ledger\'s start at the 1.14.0 release, the six reset-clock keys and the six languages\' one form (label or brackets, never à, às, alle, o, om, lúc), the two manifest examples T15 holds, the clocks, the Quick Pick\'s rows and the quota source for the later packages, the three attribution sentences to translate anew, the open questions, the report (1.15 C2 rule 3, A7 rules 2, 3, 5)', () => {
  const brief = readFileSync(join(ROOT, 'l10n', 'TRANSLATING.md'), 'utf8')
  const flat = brief.replace(/\s+/g, ' ')
  const wraps = flat.indexOf('## 1.14: hard wraps are a rule now')
  const list = flat.indexOf('## 1.15: your pending list')
  const gates = flat.indexOf('## The gates')
  assert.ok(wraps >= 0 && wraps < list && list < gates, 'the brief lacks "1.15: your pending list" after 1.14\'s sections, before the gates')
  const a = flat.slice(list, gates)
  for (const needed of [
    'For the twenty-seven languages beyond English and German.', 'node scripts/l10n-rekey.mjs --start 1339323', 'node scripts/l10n-rekey.mjs --print <id>',
    '**One form before a reset clock**', 'the ledger\'s first six entries, `review`, the English unchanged',
    '*à*, *às*, *alle*, *o*, *om*, *lúc*', '**a label** before the slot in the three `text` keys', '**brackets**, or a label with its colon, inside a sentence in the three `host` keys',
    'the slot `{3}` of "runs out at {3}" included', '„Reset: {0}"', '„vor dem Reset ({4})"', 'list each value old → new',
    '`config.resetFormat.enum.absolute`', '`config.resetFormat.enum.both`', 'T15 holds each example to what the bar prints',
    '**Every other language** keeps its form', 'the ledger\'s n=10 and n=11 of 1.14',
    '**The clocks that name their day** (`review`)', '**The Quick Pick\'s project rows** (`translate`)', '**The quota source** (`translate`)',
    '**The attribution sentences**', '`config.attribution.enum.project`', '`config.attribution.enum.session`', '`config.dashboard.sections.enum.sessions`',
    'translate anew', 'they store and show the same since 1.0', 'stay open', 'name the question beside the change',
    'Not a native speaker: the translations are an AI agent\'s.', 'node scripts/nls-sources.mjs <id>', 'test ! -e l10n/pending/<id>.json',
  ]) assert.ok(a.includes(needed), `the brief's "1.15: your pending list" does not say: ${needed}`)
  // The six keys the ledger's n=1–6 list, each whole in backticks with its slot — the reset-clock keys of the bar, the Quick
  // Pick and the notifications (RESET_CLOCK_KEYS' entries of the three files), and the six languages by their ids.
  const six = ['resets at {0}', 'resets at {0} (in {1})', 'reset at {0}', '{0}, {1} window: {2} used — resets at {3}.',
    '{0}, {1} window: exhausted — resets at {2}.', '{0}, {1} window: {2} used, runs out at {3} — before it resets at {4}.']
  for (const key of six) {
    assert.ok(RESET_CLOCK_KEYS.some(([k]) => k === key), `${J(key)} is no RESET_CLOCK_KEYS key`)
    assert.ok(a.includes(`\`${key}\` ({`), `the brief's 1.15 list does not name the reset-clock key ${J(key)} with its slot`)
  }
  assert.deepEqual([...RESET_FORM_LANGUAGES_1_15], ['fr', 'pt-br', 'it', 'pl', 'nl', 'vi'])
  for (const id of RESET_FORM_LANGUAGES_1_15) {
    assert.ok(isLanguageId(id), `${id} is no language of the registry`)
    assert.ok(a.includes(`(\`${id}\`)`), `the brief's 1.15 list does not name ${id}`)
  }
  // 2.0 Review 1 (dropped: 1.15's ledger is history at 45475e5:l10n/rekey.json) — the check of its n=1–6, guarded by
  // its base 1339323, ran no code since `l10n-rekey.mjs --start 45475e5`.
})

test('the brief\'s 1.15 section, item 2: the clocks that name their day — the measuring line\'s two keys (RESET_CLOCK_KEYS_1_15) and the prompt cache\'s and the local estimate\'s three (CLOCK_STAMP_KEYS_1_15), each whole with its slot, the two forms and the German, the three in "1.14: clock stamps" too, and the ledger\'s n=7–11 (1.15 A1 rules 2, 4; A2 rules 3, 5)', () => {
  const flat = readFileSync(join(ROOT, 'l10n', 'TRANSLATING.md'), 'utf8').replace(/\s+/g, ' ')
  const list = flat.indexOf('## 1.15: your pending list')
  const a = flat.slice(flat.indexOf('2. **The clocks that name their day**', list), flat.indexOf('3. **The Quick Pick\'s project rows**', list))
  assert.ok(list >= 0 && a.length > 0, 'the brief\'s 1.15 list lacks item 2 before item 3')
  for (const needed of [
    'the ledger\'s n=7–11, all in the `model` part, the English unchanged', '`Tu 14:00` a day or more ahead, `14:00` today', '33.6 hours',
    '`RESET_CLOCK_KEYS`', '`22:10` today, `2026-09-28 22:10` on another day', '`CLOCK_STAMP_KEYS`', '[1.14: clock stamps](#114-clock-stamps)',
    '„abgelaufen: {0}"', '„erstmals gezählt: {2}"', 'a label, a colon or brackets, never a preposition that takes a clock hour only', 'old → new',
  ]) assert.ok(a.includes(needed), `the brief's 1.15 item 2 does not say: ${needed}`)
  const slot = (key: string, keys: ReadonlyArray<readonly [string, string]>): string => (keys.find(([k]) => k === key) as readonly [string, string])[1]
  assert.deepEqual(RESET_CLOCK_KEYS_1_15.map((k) => slot(k, RESET_CLOCK_KEYS)), ['{1}', '{1}'])
  assert.deepEqual(CLOCK_STAMP_KEYS_1_15.map((k) => slot(k, CLOCK_STAMP_KEYS)), ['{0}', '{0}', '{2}'])
  for (const key of RESET_CLOCK_KEYS_1_15) assert.ok(a.includes(`\`${key}\` (${slot(key, RESET_CLOCK_KEYS)})`), `item 2 does not name ${J(key)} with its slot`)
  for (const key of CLOCK_STAMP_KEYS_1_15) assert.ok(a.includes(`\`${key}\` (${slot(key, CLOCK_STAMP_KEYS)})`), `item 2 does not name ${J(key)} with its slot`)
  const stamps = flat.slice(flat.indexOf('## 1.14: clock stamps'), flat.indexOf('## 1.14: hard wraps are a rule now'))
  for (const key of CLOCK_STAMP_KEYS_1_15) assert.ok(stamps.includes(`\`${key}\` (${slot(key, CLOCK_STAMP_KEYS)})`), `"1.14: clock stamps" does not name ${J(key)}`)
  // 2.0 Review 1 (dropped: 1.15's ledger is history at 45475e5:l10n/rekey.json) — the check of its n=7–11, guarded by
  // its base 1339323, ran no code since `l10n-rekey.mjs --start 45475e5`.
})

test('the brief\'s 1.15 section, items 3 and 5: the Quick Pick\'s four project rows, each whole with its slot, the words of (no project) and other projects as a label of their own, the German; the three attribution sentences; the ledger\'s n=12–18 (1.15 A3 rules 4, 5; A8 rules 2, 3)', () => {
  const flat = readFileSync(join(ROOT, 'l10n', 'TRANSLATING.md'), 'utf8').replace(/\s+/g, ' ')
  const list = flat.indexOf('## 1.15: your pending list')
  const a = flat.slice(flat.indexOf('3. **The Quick Pick\'s project rows**', list), flat.indexOf('4. **The quota source**', list))
  assert.ok(list >= 0 && a.length > 0, 'the brief\'s 1.15 list lacks item 3 before item 4')
  const FOUR = ['No project: {0}', 'Other projects: {0}', 'Top project — no project: {0}', 'Top project — other projects: {0}']
  const s = src()
  for (const key of FOUR) {
    assert.ok(s.keys.includes(key), `${J(key)} is no t() key of src/`)
    assert.ok(a.includes(`\`${key}\` ({0})`), `item 3 does not name ${J(key)} with its slot`)
    // Not a project-label slot: the placeholder holds a figure (§3 A3 rule 3).
    assert.equal(PROJECT_LABEL_KEYS.some(([k]) => k === key), false, `${J(key)} stands in PROJECT_LABEL_KEYS`)
  }
  for (const needed of [
    'the ledger\'s n=12–15, all in the `text` part', 'a figure (the usage, `12.4K`) — never a name', '`(no project)` and `other projects`',
    'the ledger\'s n=53 and n=54 of 1.14', '`Project {0}: {1}` stays for every other project',
    '„Kein Projekt: {0}"', '„Weitere Projekte: {0}"', '„Top-Projekt — kein Projekt: {0}"', '„Top-Projekt — weitere Projekte: {0}"',
  ]) assert.ok(a.includes(needed), `the brief's 1.15 item 3 does not say: ${needed}`)
  const german = readTable(join(ROOT, 'l10n', 'bundle.l10n.de.json'))
  assert.deepEqual(FOUR.map((k) => german[k]), ['Kein Projekt: {0}', 'Weitere Projekte: {0}', 'Top-Projekt — kein Projekt: {0}', 'Top-Projekt — weitere Projekte: {0}'])
  const five = flat.slice(flat.indexOf('5. **The attribution sentences**', list), flat.indexOf('## The gates'))
  // 1.15 fix pass (pinned and changed: F3 — the German quotes the value in German marks, „project“, as the manifest's
  // other quotations and n=19–22 do; Review 2 F3).
  assert.ok(five.includes('the ledger\'s n=16–18') && five.includes('„Dasselbe wie „project“ — bleibt, damit ein früher geschriebener Wert gültig bleibt"'), 'item 5 lacks the ledger\'s n=16–18 or the German')
  // 2.0 Review 1 (dropped: 1.15's ledger is history at 45475e5:l10n/rekey.json) — the check of its n=12–18, guarded by
  // its base 1339323, ran no code since `l10n-rekey.mjs --start 45475e5`.
})

test('the brief\'s 1.15 section, item 4: the quota source — the five keys of the ledger\'s n=19–23, the two card lines reworded by n=24–25 into the label form, each whole with its slot or its place, in their parts, the setting\'s name and values kept, the German (1.15 A5 rules 2–4, 7, 8; 1.15 fix pass after Review 2 F1)', () => {
  const flat = readFileSync(join(ROOT, 'l10n', 'TRANSLATING.md'), 'utf8').replace(/\s+/g, ' ')
  const list = flat.indexOf('## 1.15: your pending list')
  const a = flat.slice(flat.indexOf('4. **The quota source**', list), flat.indexOf('5. **The attribution sentences**', list))
  assert.ok(list >= 0 && a.length > 0, 'the brief\'s 1.15 list lacks item 4 before item 5')
  // 1.15 fix pass (pinned and changed: F1 — the card lines in the label form "Source of this figure: {0}."; the old keys are
  // n=19/20's, reworded by n=24/25 without carry, Review 2 F1).
  const MODEL = ['Token Pace makes no fetch of its own while tokenPace.quotaSource is “auto”. Source of this figure: {0}.',
    'Token Pace makes no fetch of its own while tokenPace.quotaSource is “cache”. Source of this figure: {0}.']
  const OLD_MODEL = ['Token Pace makes no fetch of its own while tokenPace.quotaSource is “auto”: this is the figure {0} last held.',
    'Token Pace makes no fetch of its own while tokenPace.quotaSource is “cache”: this is the figure {0} last held.']
  const HOST = ['Token Pace makes no fetch of its own while tokenPace.quotaSource is “auto”: the figures are what Claude Code and Codex last wrote on this machine. Fetch them from the provider from now on? That uses your Claude Code access token.',
    'Token Pace makes no fetch of its own while tokenPace.quotaSource is “cache”. Set it to “poll” to fetch from the provider.', 'Switch to poll']
  const s = src()
  for (const key of [...MODEL, ...HOST]) assert.ok(s.keys.includes(key), `${J(key)} is no t() key of src/`)
  for (const key of OLD_MODEL) assert.equal(s.keys.includes(key), false, `${J(key)} is still a t() key of src/`)
  assert.ok(a.includes(`\`${MODEL[0]}\` ({0})`), 'item 4 does not name the auto card line with its slot')
  for (const key of ['`“cache”` ({0})', `\`${HOST[0]}\``, `\`${HOST[1]}\``, '`Switch to poll`']) assert.ok(a.includes(key), `item 4 does not name ${key}`)
  for (const needed of [
    'the ledger\'s n=19–25', 'two in the `model` part and three in the `host` part', 'reworded by n=24 and n=25 after Review 2',
    'a bare noun without an article or a case ending', '`tokenPace.staleAfterMinutes`', '`Fetch quota now`',
    '`Show what is sent` and `Not now`', '`Open Settings`', 'Keep `tokenPace.quotaSource`, `auto`, `cache` and `poll` as written', 'never a figure',
    '„Kein eigener Abruf, solange tokenPace.quotaSource „auto“ ist. Quelle dieses Werts: {0}."', '„Auf poll umstellen"',
  ]) assert.ok(a.includes(needed), `the brief's 1.15 item 4 does not say: ${needed}`)
  // The German as the brief quotes it (the cache card line is the auto line's twin, not quoted).
  const german = readTable(join(ROOT, 'l10n', 'bundle.l10n.de.json'))
  for (const key of [MODEL[0], ...HOST]) assert.ok(a.includes(`„${german[key]}"`), `item 4 does not quote the German of ${J(key)}`)
  // 2.0 Review 1 (dropped: 1.15's ledger is history at 45475e5:l10n/rekey.json) — the check of its n=19–23, guarded by
  // its base 1339323, ran no code since `l10n-rekey.mjs --start 45475e5`.
})

test('the brief\'s 2.0 section: your pending list — the ledger\'s start at the 1.15.0 release, Gemini CLI and Gemini never translated (the brief\'s list and T9\'s), the five items the later packages fill in order, the open questions, the report (2.0 §3 C0 rule 3)', () => {
  const brief = readFileSync(join(ROOT, 'l10n', 'TRANSLATING.md'), 'utf8')
  const flat = brief.replace(/\s+/g, ' ')
  const before = flat.indexOf('## 1.15: your pending list')
  const list = flat.indexOf('## 2.0: your pending list')
  const gates = flat.indexOf('## The gates')
  assert.ok(before >= 0 && before < list && list < gates, 'the brief lacks "2.0: your pending list" after 1.15\'s section, before the gates')
  const a = flat.slice(list, gates)
  for (const needed of [
    'For the twenty-seven languages beyond English and German.', 'node scripts/l10n-rekey.mjs --start 45475e5', 'node scripts/l10n-rekey.mjs --print <id>',
    'node scripts/merge-l10n.mjs', 'node scripts/nls-sources.mjs <id>', 'test ! -e l10n/pending/<id>.json',
    'After 2.0\'s join a list left on disk fails `node scripts/l10n-rekey.mjs --check`.',
    '**Gemini CLI** and **Gemini** are product names: never translated, inflected or declined', '`SAME_IN_EVERY_LANGUAGE`',
    'stay open', 'name the question beside the change', 'Not a native speaker: the translations are an AI agent\'s.',
  ]) assert.ok(a.includes(needed), `the brief's "2.0: your pending list" does not say: ${needed}`)
  // The items, in order — each a heading its package fills with the keys, their slots and the German.
  const items = ['1. **The provider word**', '2. **The Gemini directory**', '3. **The long-context price**', '4. **The Gemini card and the manifest**', '5. **The records word**']
  const at = items.map((h) => a.indexOf(h))
  assert.ok(at.every((i, k) => i > 0 && (k === 0 || i > at[k - 1])), `the brief's 2.0 items are not ${items.join(', ')} in order`)
  assert.ok(a.includes('„beide Anbieter" → „alle Anbieter"') && a.includes('`tokenPace.geminiDir`') && a.includes('`config.attribution.enum.project`'))
  // The names: in the brief's "Never translated" list and in T9's, each kept whole.
  const never = flat.slice(flat.indexOf('## Never translated'), flat.indexOf('## Kept exactly'))
  for (const name of ['Gemini CLI', 'Gemini']) {
    assert.ok(never.includes(`${name},`), `"Never translated" does not list ${name}`)
    assert.ok(SAME_IN_EVERY_LANGUAGE.some(([w]) => w === name), `SAME_IN_EVERY_LANGUAGE lacks ${name}`)
  }
  assert.ok(SAME_IN_EVERY_LANGUAGE.findIndex(([w]) => w === 'Gemini CLI') < SAME_IN_EVERY_LANGUAGE.findIndex(([w]) => w === 'Gemini'), 'Gemini CLI must come before Gemini')
})

/**
 * 2.1 P1 (§4 P1 step 3, §3 B3): the seven native-speaker values 2.1 settles — [language, part, key, the value's present
 * words, the settled words]. Not on any list: O1 writes them beside its lists (§3 E1 rule 2). The brief quotes both
 * sides, and the part holds one of them — the old before O1, the new after it.
 */
const SETTLED_2_1: ReadonlyArray<readonly [string, string, string, string, string]> = [
  ['ar', 'host', 'Token Pace makes no fetch of its own while tokenPace.quotaSource is “auto”: the figures are what Claude Code and Codex last wrote on this machine. Fetch them from the provider from now on? That uses your Claude Code access token.',
    'Claude Code و Codex', 'Claude Code وCodex'],
  ['he', 'model', 'one per recorded response', 'אחד לכל תשובה שנרשמה', 'אחת לכל תשובה שנרשמה'],
  ['he', 'model', 'one per recorded response; a Codex token_count event is not necessarily one turn', 'אחד לכל', 'אחת לכל'],
  ['ar', 'model', 'Since this VS Code window opened: {0} Gemini CLI responses with a recorded total below input + output, counted as recorded.', 'محسوبة كما سُجلت: {0}.', 'محسوبة كما سُجلت ({0}).'],
  ['ar', 'model', 'Since this VS Code window opened: {0} Gemini CLI tool calls without a usable name or id, not counted.', 'غير محسوبة: {0}.', 'غير محسوبة ({0}).'],
  ['he', 'model', 'Since this VS Code window opened: {0} Gemini CLI responses with a recorded total below input + output, counted as recorded.', 'נספרו כפי שנרשמו: {0}.', 'נספרו כפי שנרשמו ({0}).'],
  ['he', 'model', 'Since this VS Code window opened: {0} Gemini CLI tool calls without a usable name or id, not counted.', 'לא נספרו: {0}.', 'לא נספרו ({0}).'],
]

test('the brief\'s 2.1 section: your pending list — the ledger\'s start at the 2.0.0 release, no manifest change, the product names never translated, the three items in order (the warning per program, the one-way invitation, the settled native-speaker values for O1 only — the seven values old → new, each held by its part), the report (2.1 P1, §3 B3)', () => {
  const brief = readFileSync(join(ROOT, 'l10n', 'TRANSLATING.md'), 'utf8')
  const flat = brief.replace(/\s+/g, ' ')
  const before = flat.indexOf('## 2.0: your pending list')
  const list = flat.indexOf('## 2.1: your pending list')
  const gates = flat.indexOf('## The gates')
  assert.ok(before >= 0 && before < list && list < gates, 'the brief lacks "2.1: your pending list" after 2.0\'s section, before the gates')
  const a = flat.slice(list, gates)
  for (const needed of [
    'For the twenty-seven languages beyond English and German.', 'node scripts/l10n-rekey.mjs --start 386c50c', '2.0\'s 43 entries are done',
    'node scripts/l10n-rekey.mjs --print <id>', 'node scripts/merge-l10n.mjs', 'test ! -e l10n/pending/<id>.json',
    '2.1 changes no manifest value, so no `package.nls.<id>.json`', 'After 2.1\'s join a list left on disk fails `node scripts/l10n-rekey.mjs --check`.',
    '**Claude Code**, **Codex** and **Gemini CLI** stay product names: never translated, inflected or declined',
    'Codex keeps its files, so no sentence names it.', 'Only Claude Code has a status line',
    'They are not on any list', 'a value it thinks wrong beyond them is reported, never changed',
    'stay open', 'name the question beside the change', 'Not a native speaker: the translations are an AI agent\'s.',
  ]) assert.ok(a.includes(needed), `the brief's "2.1: your pending list" does not say: ${needed}`)
  const items = ['1. **The warning before stored data is cleared**', '2. **The invitation with one way**', '3. **Settled native-speaker values (O1 only)**']
  const at = items.map((h) => a.indexOf(h))
  assert.ok(at.every((i, k) => i > 0 && (k === 0 || i > at[k - 1])), `the brief's 2.1 items are not ${items.join(', ')} in order`)
  for (const [n, id] of [['S1', 'ar'], ['S2', 'he'], ['S3', 'ar and he']]) assert.ok(a.includes(`**${n} (${id},`), `the brief's item 3 does not name ${n} (${id})`)
  // The seven values: the brief quotes the present words and the settled ones; the part holds one of the two.
  assert.equal(SETTLED_2_1.length, 7)
  const item3 = a.slice(at[2])
  for (const [id, part, key, old, settled] of SETTLED_2_1) {
    assert.ok(item3.includes(old), `the brief does not quote ${id}'s ${J(old)}`)
    assert.ok(item3.includes(settled), `the brief does not quote ${id}'s settled ${J(settled)}`)
    const value = (JSON.parse(readFileSync(join(ROOT, 'l10n', 'parts', `${part}.${id}.json`), 'utf8')) as Record<string, string>)[key]
    assert.equal(typeof value, 'string', `l10n/parts/${part}.${id}.json has no ${J(key)}`)
    // 2.1 P6 (a) (pinned and changed: the old words or the settled ones → at the join the settled words, and the old ones
    // gone — O1 wrote the seven, §3 E1 rule 2; while PENDING_ALLOWED either is accepted, as P1 wrote it).
    if (PENDING_ALLOWED) assert.ok(value.includes(old) || value.includes(settled), `l10n/parts/${part}.${id}.json ${J(key)} holds neither ${J(old)} nor ${J(settled)}: ${J(value)}`)
    else {
      assert.ok(value.includes(settled), `l10n/parts/${part}.${id}.json ${J(key)} does not hold the settled ${J(settled)} at the join: ${J(value)}`)
      assert.equal(value.includes(old), false, `l10n/parts/${part}.${id}.json ${J(key)} still holds ${J(old)} at the join: ${J(value)}`)
    }
  }
})

/**
 * 2.1 P6 (a) (§3 B3 S3, §3 E2 (a)): a page regular expression of 1.14 B5 as src/webview/main.ts declares it — `const <name> =
 * /…/<flags>;` on one line, read from the source as a string (the frame renders no page). LABEL_GLUE_RE glues a figure to
 * the label's colon before it, BRACKET_GLUE_RE a bracketed figure to the word before it.
 */
function pageGlueRe(name: 'LABEL_GLUE_RE' | 'BRACKET_GLUE_RE'): RegExp {
  const m = new RegExp(`^const ${name} = /(.+)/([a-z]*);$`, 'm').exec(readFileSync(join(ROOT, 'src', 'webview', 'main.ts'), 'utf8'))
  assert.ok(m, `src/webview/main.ts no longer declares ${name} on one line`)
  return new RegExp(m[1], m[2])
}

/**
 * 2.1 P6 (a) (§3 B3 S3): the form a value gives the count in `slot` — 'label' when the page's LABEL_GLUE_RE glues the figure
 * to a label's colon, 'bracket' when BRACKET_GLUE_RE glues the bracketed figure to the word before it, 'neither' else. The
 * slot is filled with a figure ("1,234") first, as the page gets the text.
 */
function countForm(value: string, slot: string, label: RegExp, bracket: RegExp): 'label' | 'bracket' | 'neither' {
  const filled = value.split(slot).join('1,234')
  if (filled.replace(label, '$1\u00a0').includes('\u00a01,234')) return 'label'
  if (filled.replace(bracket, '$1\u00a0').includes('\u00a0(1,234')) return 'bracket'
  return 'neither'
}

test('the settled S3 values at the join: Arabic\'s and Hebrew\'s two plural Gemini CLI Data quality lines take the bracket form for the count after the sentence\'s own "Since this VS Code window opened:" — the page\'s BRACKET_GLUE_RE glues "(1,234)" to the word before it, as LABEL_GLUE_RE glued the old second colon; both forms are legal, a bare figure after a word is neither and is caught; the English and the German keep the label form after their one colon (2.1 §3 B3 S3, §3 E2 (a))', () => {
  const label = pageGlueRe('LABEL_GLUE_RE')
  const bracket = pageGlueRe('BRACKET_GLUE_RE')
  const s3 = SETTLED_2_1.filter(([, , , , settled]) => settled.includes('({0})'))
  assert.deepEqual(s3.map(([id]) => id), ['ar', 'ar', 'he', 'he'])
  for (const [id, , key, old, settled] of s3) {
    // What the page gets: the merged bundle's value, the settled words in it and the bracket form.
    const value = readTable(join(ROOT, 'l10n', `bundle.l10n.${id}.json`))[key]
    assert.equal(typeof value, 'string', `${id}: the bundle has no ${J(key)}`)
    assert.ok(value.includes(settled), `${id}: ${J(key)} does not hold ${J(settled)}: ${J(value)}`)
    assert.equal(countForm(value, '{0}', label, bracket), 'bracket', `${id}: ${J(value)}`)
    // The value's own label colon (the sentence's "Since this VS Code window opened:") opens on a word, not on the figure.
    assert.equal(value.split('{0}').length, 2, `${id}: ${J(value)} writes {0} more than once`)
    // The old second colon was the label form — legal too, so S3's bracket removed again is no failure of the rule.
    assert.equal(countForm(value.replace(settled, old), '{0}', label, bracket), 'label', `${id}: the old value`)
    // A figure after a bare word (neither the colon nor the bracket) is neither, and is caught.
    const bare = value.replace(settled, settled.replace(' ({0})', ' {0}'))
    assert.notEqual(bare, value)
    assert.equal(countForm(bare, '{0}', label, bracket), 'neither', `${id}: ${J(bare)}`)
  }
  // The German, as the English, puts the count right after the sentence's one colon: the label form, one colon in the value
  // — S3 is ar's and he's alone, whose values name the count at the sentence's end.
  const de = readTable(join(ROOT, 'l10n', 'bundle.l10n.de.json'))
  for (const [, , key] of s3) {
    assert.equal(countForm(key, '{0}', label, bracket), 'label', `en: ${J(key)}`)
    assert.equal(countForm(de[key], '{0}', label, bracket), 'label', `de: ${J(de[key])}`)
    assert.equal(de[key].split(':').length, 2, `de: ${J(de[key])} writes more than one colon`)
  }
})

// ---------------------------------------------------------------------------
// 1.15 P6 (a): the join — the six languages' one reset form (A7 rule 4) and the quota source's literals (Review 2 F6)
// ---------------------------------------------------------------------------

/**
 * 1.15 A7 rule 4 (P6 (a)): the values of a language of RESET_FORM_LANGUAGES_1_15 that write one of its clock-only
 * prepositions (RESET_FORM_PREPOSITIONS_1_15) right before a RESET_CLOCK_KEYS slot — each named with its key and slot, as
 * germanClockProblems names German's „um". A language without a list (the other twenty-one) has none by definition.
 */
function resetFormProblems(id: string, bundle: Record<string, string>): string[] {
  const words = RESET_FORM_PREPOSITIONS_1_15[id] ?? []
  if (words.length === 0) return []
  const before = (ph: string): RegExp => new RegExp(`(?<!\\p{L})(?:${words.map((w) => reEsc(w.trim())).join('|')})\\s+${reEsc(ph)}`, 'iu')
  return RESET_CLOCK_KEYS
    .filter(([key, ph]) => typeof bundle[key] === 'string' && before(ph).test(bundle[key]))
    .map(([key, ph]) => `${id}: ${J(key)} writes a clock-only preposition before ${ph}: ${J(bundle[key])}`)
}

/** What stands right before a reset clock's slot: nothing (the slot opens the value), a label's colon, a bracket — or what else. */
function resetFormBefore(value: string, ph: string): string {
  const head = value.slice(0, value.indexOf(ph))
  if (head === '') return 'first'
  if (/:\s$/u.test(head)) return 'label'
  if (head.endsWith('(')) return 'bracket'
  return `other ${J(head.slice(-12))}`
}

test('the six languages\' one reset form: in fr, pt-br, it, pl, nl and vi no value of a RESET_CLOCK_KEYS slot writes a clock-only preposition before it — every slot opens its value, follows a label\'s colon or a bracket, in the bar, the notifications and the explanation alike —, the bar two days before its reset reads the label form, the manifest\'s examples follow the bar, and a 1.14 value back is caught (1.15 A7 rules 1, 2, 4; §7a Q1)', (t) => {
  const skipped: string[] = []
  assert.deepEqual(Object.keys(RESET_FORM_PREPOSITIONS_1_15), [...RESET_FORM_LANGUAGES_1_15])
  const absolute: BarVariant = { settings: { ...NO_BAR, 'tokenPace.resetFormat': 'absolute' }, at: BAR_FIXTURE.weekdayAt }
  const barIn = (id: string, bundle: Record<string, string>): string[] => {
    assert.ok(isLanguageId(id), `${id} is no language of the registry`)
    try {
      setBundle(bundle)
      setLocale(intlTag(languageEntry(id).locale, id))
      setLang(id)
      setDir(languageDir(id))
      return barTexts(absolute).map(barSpaces)
    } finally {
      pristine()
    }
  }
  // The bar's reset part two days before the reset (BAR_FIXTURE.weekdayAt: Saturday 06:00, the reset Monday 06:00), as O1
  // wrote each language's 'resets at {0}' (French with a no-break space before the colon — barSpaces reads it as a space).
  const BAR: Record<string, string> = {
    fr: '· réinit. : lun. 06:00', 'pt-br': '· renovação: seg. 06:00', it: '· reset: lun 06:00', pl: '· reset: pon. 06:00',
    nl: '· reset: ma 06:00', vi: '· đặt lại: Thứ 2 06:00',
  }
  // 1.14's values of 'resets at {0}' (O1's report, old → new) — the mutation: one value back.
  const OLD: Record<string, string> = {
    fr: 'réinit. à {0}', 'pt-br': 'renova às {0}', it: 'reset alle {0}', pl: 'reset o {0}', nl: 'reset om {0}', vi: 'đặt lại lúc {0}',
  }
  for (const id of RESET_FORM_LANGUAGES_1_15) {
    assert.ok(ON_DISK.includes(id), `${id} has no files`)
    const bundle = readTable(join(ROOT, 'l10n', `bundle.l10n.${id}.json`))
    const file = `package.nls.${id}.json`
    const nls = readTable(join(ROOT, file))
    for (const [key] of RESET_CLOCK_KEYS) assert.equal(typeof bundle[key], 'string', `${id}: ${J(key)} has no value`)
    assert.deepEqual(resetFormProblems(id, bundle), [])
    // One form: the label or the bracket form (or the slot first, as the English's '{0} (in {1})') in every slot.
    assert.deepEqual(RESET_CLOCK_KEYS.map(([key, ph]) => [key, ph, resetFormBefore(bundle[key], ph)])
      .filter(([, , form]) => !['first', 'label', 'bracket'].includes(form)), [], `${id}: a slot in another form`)
    const bar = barIn(id, bundle)
    // 2.1.2 C2 (audit A6-3): what the bar prints and T15 over the language are Intl's (CLDR 48's words) — held under it;
    // under an older CLDR a language whose bar differs is skipped and named (vi under CLDR 47: `Th 2`).
    if (CLDR_HOLDS || (bar.includes(BAR[id]) && barExampleProblems(id, file, nls, bundle).length === 0)) {
      assert.ok(bar.includes(BAR[id]), `${id}: the bar prints ${J(bar)}`)
      // The manifest's examples follow the bar (T15 over the language) and quote the same reset part (1.15 A7 rule 2).
      assert.deepEqual(barExampleProblems(id, file, nls, bundle), [])
    } else {
      skipped.push(id)
    }
    assert.ok(quotedExamples(nls['config.resetFormat.enum.absolute']).includes(BAR[id]), `${id}: the absolute example does not quote ${J(BAR[id])}`)
    // The mutation: 1.14's value back — caught by key and slot, the bar prints it, and T15 finds the manifest's example
    // (the label form) no longer what the bar prints.
    const back = { ...bundle, 'resets at {0}': OLD[id] }
    assert.deepEqual(resetFormProblems(id, back), [`${id}: "resets at {0}" writes a clock-only preposition before {0}: ${J(OLD[id])}`])
    assert.equal(barIn(id, back).includes(BAR[id]), false, `${id}: the old value still prints the label form`)
    assert.ok(barExampleProblems(id, file, nls, back).length > 0, `${id}: T15 misses the old value`)
    // And each of the language's prepositions put before every slot, one slot at a time — each caught, alone.
    for (const word of RESET_FORM_PREPOSITIONS_1_15[id]) {
      for (const [key, ph] of RESET_CLOCK_KEYS) {
        const found = resetFormProblems(id, { ...bundle, [key]: bundle[key].replace(ph, `${word}${ph}`) })
        assert.equal(found.length, 1, `${id}: ${J(word)} before ${ph} of ${J(key)}: ${J(found)}`)
        assert.ok(found[0].startsWith(`${id}: ${J(key)} writes a clock-only preposition before ${ph}`), J(found))
      }
    }
  }
  // Not a rule over the other twenty-one (§0b.14): a language without a list keeps its form (Russian's „сброс в {0}").
  const ru = readTable(join(ROOT, 'l10n', 'bundle.l10n.ru.json'))
  assert.deepEqual(resetFormProblems('ru', ru), [])
  assert.deepEqual(resetFormProblems('de', readTable(join(ROOT, 'l10n', 'bundle.l10n.de.json'))), [])
  if (skipped.length > 0) t.diagnostic(`the bar's reset part and T15 not compared for ${skipped.join(', ')}: ${CLDR_SKIP}`)
})

/**
 * 1.15 Review 2 F6 (P6 (a)): the quota source's five keys of the ledger's n=21–25 (n=19/20's card lines were reworded by
 * n=24/25 without carry) — each with the literals its English writes: the setting's name tokenPace.quotaSource and its
 * values auto, cache and poll, never translated (l10n/TRANSLATING.md "1.15: your pending list", item 4: "Keep
 * `tokenPace.quotaSource`, `auto`, `cache` and `poll` as written"). The bidi units check cannot hold them: the pseudo-RTL
 * bundle translates every word, the value too (Review 2 F6). A literal history of 1.15 — the keys as the ledger closed.
 */
export const QUOTA_SOURCE_LITERALS_1_15: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
  ['Token Pace makes no fetch of its own while tokenPace.quotaSource is “auto”. Source of this figure: {0}.', ['tokenPace.quotaSource', 'auto']],
  ['Token Pace makes no fetch of its own while tokenPace.quotaSource is “cache”. Source of this figure: {0}.', ['tokenPace.quotaSource', 'cache']],
  ['Token Pace makes no fetch of its own while tokenPace.quotaSource is “auto”: the figures are what Claude Code and Codex last wrote on this machine. Fetch them from the provider from now on? That uses your Claude Code access token.', ['tokenPace.quotaSource', 'auto']],
  ['Token Pace makes no fetch of its own while tokenPace.quotaSource is “cache”. Set it to “poll” to fetch from the provider.', ['tokenPace.quotaSource', 'cache', 'poll']],
  ['Switch to poll', ['poll']],
]
const QUOTA_SOURCE_WORDS = ['tokenPace.quotaSource', 'auto', 'cache', 'poll'] as const

/**
 * How often a value writes a literal as a whole identifier: bounded by ASCII letters, digits, `_` and `.` only — a
 * particle of another script may follow it (Korean „poll로 전환", a Japanese に), a quotation mark or a bracket may
 * stand around it.
 */
function literalCount(value: string, literal: string): number {
  return [...value.matchAll(new RegExp(`(?<![A-Za-z0-9_.])${reEsc(literal)}(?![A-Za-z0-9_])`, 'g'))].length
}

/** The quota source's keys whose value writes tokenPace.quotaSource, auto, cache or poll another number of times than the English. */
function quotaLiteralProblems(id: string, bundle: Record<string, string>): string[] {
  const out: string[] = []
  for (const [key] of QUOTA_SOURCE_LITERALS_1_15) {
    const value = bundle[key]
    if (typeof value !== 'string') { out.push(`${id}: ${J(key)} has no value`); continue }
    for (const word of QUOTA_SOURCE_WORDS) {
      const want = literalCount(key, word)
      const got = literalCount(value, word)
      if (got !== want) out.push(`${id}: ${J(key)} writes ${word} ${got} time(s), the English ${want}: ${J(value)}`)
    }
  }
  return out
}

test('the quota source\'s literals: every language\'s values of the ledger\'s n=21–25 — the card\'s two lines, the question under auto, the message under cache, Switch to poll — keep tokenPace.quotaSource and the literal auto, cache and poll as the English writes them, a particle of another script after one allowed; one translated back is caught (1.15 A5 rule 7; Review 2 F6)', () => {
  const s = src()
  for (const [key, literals] of QUOTA_SOURCE_LITERALS_1_15) {
    assert.ok(s.keys.includes(key), `${J(key)} is no t() key of src/`)
    // The list names what the English writes, no more, no less.
    assert.deepEqual(QUOTA_SOURCE_WORDS.filter((w) => literalCount(key, w) > 0), [...literals], J(key))
  }
  // The values are the setting's own (package.json).
  const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { contributes: { configuration: Array<{ properties: Record<string, { enum?: string[] }> }> } }
  const quotaSource = manifest.contributes.configuration.map((c) => c.properties['tokenPace.quotaSource']).find(Boolean)
  assert.deepEqual([...(quotaSource?.enum ?? [])].sort(), ['auto', 'cache', 'poll'])
  // 2.0 Review 1 (dropped: 1.15's ledger is history at 45475e5:l10n/rekey.json) — the check of its n=21–25, guarded by
  // its base 1339323, ran no code since `l10n-rekey.mjs --start 45475e5`.
  // Every language on disk — German and the twenty-seven. (Korean turns the colon after “auto” in the question into a
  // sentence break — the words unchanged, which is all this rule holds; Arabic keeps the colon — Review L reader R1 of 1.15.)
  assert.equal(ON_DISK.length, LANGUAGE_IDS.length - 1)
  for (const id of ON_DISK) assert.deepEqual(quotaLiteralProblems(id, readTable(join(ROOT, 'l10n', `bundle.l10n.${id}.json`))), [], id)
  // The mutations: a value translated, the setting's name translated, a literal dropped — each caught, by key.
  const ko = readTable(join(ROOT, 'l10n', 'bundle.l10n.ko.json'))
  assert.equal(ko['Switch to poll'], 'poll로 전환')
  assert.deepEqual(quotaLiteralProblems('ko', { ...ko, 'Switch to poll': '폴링으로 전환' }), ['ko: "Switch to poll" writes poll 0 time(s), the English 1: "폴링으로 전환"'])
  const german = readTable(join(ROOT, 'l10n', 'bundle.l10n.de.json'))
  const [card] = QUOTA_SOURCE_LITERALS_1_15[0]
  assert.equal(quotaLiteralProblems('de', { ...german, [card]: german[card].replace('„auto“', '„automatisch“') }).length, 1)
  assert.equal(quotaLiteralProblems('de', { ...german, [card]: german[card].replace('tokenPace.quotaSource', 'Kontingentquelle') }).length, 1)
  const ar = readTable(join(ROOT, 'l10n', 'bundle.l10n.ar.json'))
  const [cacheMessage] = QUOTA_SOURCE_LITERALS_1_15[3]
  const arPoll = ar[cacheMessage].replace(/(?<![A-Za-z])poll(?![A-Za-z])/, 'استطلاع')
  assert.deepEqual(quotaLiteralProblems('ar', { ...ar, [cacheMessage]: arPoll }), [`ar: ${J(cacheMessage)} writes poll 0 time(s), the English 1: ${J(arPoll)}`])
  const [question] = QUOTA_SOURCE_LITERALS_1_15[2]
  const noQuestion = { ...german }
  delete noQuestion[question]
  assert.deepEqual(quotaLiteralProblems('de', noQuestion), [`de: ${J(question)} has no value`])
})

// ---------------------------------------------------------------------------
// 2.0 P10 (a): the join — the product names of 2.0 (§3 E2 (a), the quota source's literals of 1.15 as the pattern)
// ---------------------------------------------------------------------------

/**
 * 2.0 P10 (a) (§3 E2 (a)): every key whose English names the third provider — `[where, key, names]`, `where` the bundle
 * (a t() key) or the manifest (a package.nls.json key), `names` what its English writes: "Gemini CLI" or, in prose,
 * "Gemini". Both are product names, never translated, inflected or declined (l10n/TRANSLATING.md, "Never translated";
 * T9's SAME_IN_EVERY_LANGUAGE): every language's value of such a key writes each name whole, at least as often as the
 * English — a language may name the product where the English says "it" (ja and ko in the Gemini card's sentence, "… for
 * Gemini CLI" for "… for it"), never less. The store name (`displayName`) is the English in every language besides
 * (PRODUCT_NAME_NLS_KEYS, T10 — P7's exemption of T9 stays). A literal of 2.0 — the keys as the ledger closed at n=43;
 * the test holds it to the English, so a later key that names Gemini joins it by name.
 */
export const PRODUCT_NAMES_2_0: ReadonlyArray<readonly ['bundle' | 'nls', string, ReadonlyArray<string>]> = [
  // src/adapters/index.ts — the Gemini card's sentence, the retention sentence and the cache-economy note.
  ['bundle', 'Gemini CLI keeps no quota on this machine, and its plans count requests, not tokens — Token Pace shows no limit, no reset and no pace for it.', ['Gemini CLI']],
  ['bundle', 'Gemini CLI deletes chat recordings after 30 days by default; usage Token Pace had not read before then is not counted.', ['Gemini CLI']],
  ['bundle', 'counterfactual: cache reads at the input rate (Gemini bills no cache write)', ['Gemini']],
  // src/viewModel.ts — the empty state and the Data quality lines.
  ['bundle', 'No transcripts found yet. Check that Claude Code, Codex or Gemini CLI has run on this machine, and that tokenPace.claudeDir / tokenPace.codexDir / tokenPace.geminiDir point at their directories.', ['Gemini CLI']],
  ['bundle', 'Since this VS Code window opened: 1 Gemini CLI response with a recorded total below input + output, counted as recorded.', ['Gemini CLI']],
  ['bundle', 'Since this VS Code window opened: {0} Gemini CLI responses with a recorded total below input + output, counted as recorded.', ['Gemini CLI']],
  ['bundle', 'Since this VS Code window opened: 1 Gemini CLI tool call without a usable name or id, not counted.', ['Gemini CLI']],
  ['bundle', 'Since this VS Code window opened: {0} Gemini CLI tool calls without a usable name or id, not counted.', ['Gemini CLI']],
  ['bundle', '1 Gemini CLI recording holds {0} counted ids, the most kept per recording — a rewrite of it may count a forgotten id again.', ['Gemini CLI']],
  ['bundle', '{0} Gemini CLI recordings hold {1} counted ids, the most kept per recording — a rewrite of one may count a forgotten id again.', ['Gemini CLI']],
  // src/extension.ts — the remote hint.
  ['bundle', 'Token Pace found no Claude Code, Codex or Gemini CLI transcripts on this host (remote "{0}"). The extension runs on one side of the connection only. If your transcripts are on the local machine, Token Pace can be moved there (one click writes "remote.extensionKind" into your user settings and offers a reload); if they are on this host, point tokenPace.claudeDir / tokenPace.codexDir / tokenPace.geminiDir at them.', ['Gemini CLI']],
  // package.nls.json — the store's name and description, the workspace trust line, the settings.
  ['nls', 'displayName', ['Gemini CLI']],
  ['nls', 'description', ['Gemini CLI']],
  ['nls', 'capabilities.untrustedWorkspaces', ['Gemini CLI']],
  ['nls', 'config.planName.gemini.description', ['Gemini CLI']],
  ['nls', 'config.summary.scope.enum.gemini', ['Gemini CLI']],
  ['nls', 'config.dashboard.sections.enum.agents', ['Gemini CLI']],
  ['nls', 'config.dashboard.sections.enum.context', ['Gemini CLI']],
  ['nls', 'config.chart.modelStyle.description', ['Gemini CLI']],
  ['nls', 'config.geminiDir.description', ['Gemini CLI']],
  ['nls', 'config.retentionDays.description', ['Gemini CLI']],
  ['nls', 'config.attribution.description', ['Gemini CLI']],
  ['nls', 'walkthrough.getStarted.openDashboard.description', ['Gemini CLI']],
]
const PRODUCT_NAME_WORDS_2_0 = ['Gemini CLI', 'Gemini'] as const

/**
 * 2.1 P5 (the lead's routing of 2.1 P1's watch item): 2.0's list stays as history (its 23 keys, the 2.0 pin); 2.1's is
 * that list and the 2.1 keys whose English names Gemini CLI — the ledger's n=3, Clear Stored Data's Gemini CLI line —,
 * so the completeness scan below compares the English with the union. Until O1 such a key stands on every language's
 * pending list (`translate`): the language's bundle has no value for it and t() shows the English, which the value
 * check accepts for a key the language's own list names, and for no other. P6 (a) confirms or extends the list after
 * the join (§3 E2 (a)).
 * 2.1 P6 (a) (Review 2's recommendation, the lead's routing): and the ledger's n=2, Clear Stored Data's Claude Code line —
 * the line's whole point is to name the program, so "Claude Code" stays whole in it in every language, as "Gemini CLI" in
 * n=3. The two are the 2.1 ledger's provider-naming keys (n=1 and n=4 name none). The completeness scan's needle stays
 * "Gemini" (a key whose English writes Claude Code is no product-name key by that alone — 2.0's list names none for it);
 * a row naming Claude Code is held to its key's English by name instead.
 */
export const PRODUCT_NAMES_2_1: ReadonlyArray<readonly ['bundle' | 'nls', string, ReadonlyArray<string>]> = [
  ...PRODUCT_NAMES_2_0,
  // src/adapters/index.ts — Clear Stored Data's line for Claude Code (2.1 §3 B1, ledger n=2; 2.1 P6 (a)).
  ['bundle', 'Claude Code deletes its transcripts after 30 days by default, so usage history older than that is lost for good.', ['Claude Code']],
  // src/adapters/index.ts — Clear Stored Data's line for Gemini CLI (2.1 §3 B1, ledger n=3).
  ['bundle', 'Gemini CLI deletes its chat recordings after 30 days by default, so usage history older than that is lost for good.', ['Gemini CLI']],
]
/** 2.1 P6 (a): the 2.1 keys of PRODUCT_NAMES_2_1, in the ledger's order (n=2, n=3). */
const PRODUCT_NAMES_2_1_ONLY = PRODUCT_NAMES_2_1.slice(PRODUCT_NAMES_2_0.length)

/** The bundle keys a language's pending list still names (l10n/pending/<id>.json) — none once the language is done. */
function pendingBundleKeys(id: string): Set<string> {
  const file = join(ROOT, 'l10n', 'pending', `${id}.json`)
  if (!existsSync(file)) return new Set()
  return new Set(Object.keys((JSON.parse(readFileSync(file, 'utf8')) as { bundle?: Record<string, unknown> }).bundle ?? {}))
}

/**
 * How often a value writes a product name whole: no ASCII letter, digit or `_` on either side — a compound's hyphen
 * (Hungarian „Gemini CLI-felvétel", Finnish „Gemini CLI -sovellus"), a particle of another script (Korean „Gemini CLI는"),
 * a quotation mark or a bracket may stand beside it. "Gemini" counts inside "Gemini CLI" too.
 */
function productNameCount(value: string, name: string): number {
  return [...value.matchAll(new RegExp(`(?<![A-Za-z0-9_])${reEsc(name)}(?![A-Za-z0-9_])`, 'g'))].length
}

/**
 * The PRODUCT_NAMES_2_1 keys whose value writes a product name fewer times than the English, or has no value. 2.1 P5
 * (pinned and changed: PRODUCT_NAMES_2_0 → PRODUCT_NAMES_2_1, and `pending` — the bundle keys the language's own list
 * names, which have no value until O1 and show the English): such a key without a value is no problem. 2.1 P6 (a)
 * (pinned and changed: the names counted are 2.0's two and the row's own — "Claude Code" in n=2's row; a 2.0 row's own
 * names are among 2.0's two, so its check is 2.0's).
 */
function productNameProblems(id: string, bundle: Record<string, string>, nls: Record<string, string>, english: Record<string, string>,
  pending: ReadonlySet<string> = new Set()): string[] {
  const out: string[] = []
  for (const [where, key, names] of PRODUCT_NAMES_2_1) {
    const en = where === 'bundle' ? key : english[key]
    const value = where === 'bundle' ? bundle[key] : nls[key]
    if (typeof value !== 'string' && where === 'bundle' && pending.has(key)) continue
    if (typeof value !== 'string') { out.push(`${id}: ${where} ${J(key)} has no value`); continue }
    for (const name of new Set([...names, ...PRODUCT_NAME_WORDS_2_0])) {
      const want = productNameCount(en, name)
      const got = productNameCount(value, name)
      if (got < want) out.push(`${id}: ${where} ${J(key)} writes ${name} ${got} time(s), the English ${want}: ${J(value)}`)
    }
  }
  return out
}

test('the product names of 2.0 and 2.1: every key whose English names Gemini CLI or Gemini — eleven t() keys and twelve manifest keys of 2.0, PRODUCT_NAMES_2_0 — and 2.1\'s two t() keys, Clear Stored Data\'s Claude Code and Gemini CLI lines (the ledger\'s n=2 and n=3), PRODUCT_NAMES_2_1, keep each name whole in every language, German and the twenty-seven, at least as often as the English; the store name is the English in all twenty-eight; a name translated, declined or dropped is caught (2.0 §3 E2 (a), T10; 2.1 §3 E2 (a))', () => {
  const s = src()
  // The list is the English: every t() key and every manifest value that writes "Gemini", each with the names it writes.
  const namesOf = (en: string): string[] => [
    ...(productNameCount(en, 'Gemini CLI') > 0 ? ['Gemini CLI'] : []),
    ...(productNameCount(en, 'Gemini') > productNameCount(en, 'Gemini CLI') ? ['Gemini'] : []),
  ]
  const scan = [
    ...s.keys.filter((k) => k.includes('Gemini')).map((k) => ['bundle', k, namesOf(k)]),
    ...Object.entries(s.english).filter(([, en]) => en.includes('Gemini')).map(([k, en]) => ['nls', k, namesOf(en)]),
  ]
  // 2.1 P5 (pinned and changed: the scan against PRODUCT_NAMES_2_0 and [11, 12] → PRODUCT_NAMES_2_1 and [12, 12] — the ledger's
  // n=3 names Gemini CLI; 2.0's list stays its 23 keys).
  // 2.1 P6 (a) (pinned and changed: [12, 12] → [13, 12] — the ledger's n=2 joins with Claude Code): the scan's needle stays
  // "Gemini", and the rows that name Claude Code alone are held apart — each a t() key of src/ whose English writes the
  // name, with its names as the English writes them; the rest of the list is the scan.
  const listed = PRODUCT_NAMES_2_1.map(([where, key, names]) => [where, key, [...names]])
  const claudeRows = listed.filter(([, , names]) => (names as string[]).includes('Claude Code'))
  assert.deepEqual(claudeRows.map(([where, key]) => [where, key]), [['bundle', PRODUCT_NAMES_2_1_ONLY[0][1]]])
  for (const [where, key, names] of claudeRows) {
    assert.ok(where === 'bundle' && s.keys.includes(key as string), `${J(key)} is no t() key of src/`)
    assert.deepEqual(names, ['Claude Code'])
    assert.equal(productNameCount(key as string, 'Claude Code'), 1, J(key))
    assert.equal(productNameCount(key as string, 'Gemini'), 0, J(key))
  }
  const byKey = (a: unknown[], b: unknown[]): number => (J(a) < J(b) ? -1 : 1)
  assert.deepEqual(listed.filter((row) => !claudeRows.includes(row)).sort(byKey), [...scan].sort(byKey))
  assert.deepEqual([PRODUCT_NAMES_2_0.filter(([w]) => w === 'bundle').length, PRODUCT_NAMES_2_0.filter(([w]) => w === 'nls').length], [11, 12])
  assert.deepEqual([PRODUCT_NAMES_2_1.filter(([w]) => w === 'bundle').length, PRODUCT_NAMES_2_1.filter(([w]) => w === 'nls').length], [13, 12])
  assert.deepEqual(PRODUCT_NAMES_2_1_ONLY.map(([, , names]) => [...names]), [['Claude Code'], ['Gemini CLI']])
  // The names are T9's and the brief's, "Gemini CLI" before "Gemini"; the store name keys stay P7's two.
  for (const name of PRODUCT_NAME_WORDS_2_0) assert.ok(SAME_IN_EVERY_LANGUAGE.some(([w]) => w === name), `SAME_IN_EVERY_LANGUAGE lacks ${name}`)
  assert.deepEqual([...PRODUCT_NAME_NLS_KEYS], ['displayName', 'command.category'])
  assert.equal(s.english.displayName, 'Token Pace — Claude Code, Codex & Gemini CLI')
  // Every language on disk — German and the twenty-seven, none with a key of the list left to do. 2.1 P1 (pinned and
  // changed: `assert.equal(PENDING_ALLOWED, false)` — 2.0's join, read from the frame's live line; `l10n-rekey.mjs --start
  // 386c50c` set it true again with 2.1's lists on disk): what it held — no language has one of the 23 keys left to do —
  // is asked of the lists themselves: none names a key of PRODUCT_NAMES_2_0.
  const pendingDir = join(ROOT, 'l10n', 'pending')
  for (const f of existsSync(pendingDir) ? readdirSync(pendingDir).filter((n) => n.endsWith('.json')) : []) {
    const list = JSON.parse(readFileSync(join(pendingDir, f), 'utf8')) as { bundle?: Record<string, unknown>; nls?: Record<string, unknown> }
    for (const [where, key] of PRODUCT_NAMES_2_0) {
      assert.equal(Object.prototype.hasOwnProperty.call((where === 'bundle' ? list.bundle : list.nls) ?? {}, key), false, `l10n/pending/${f} lists ${where} ${J(key)}`)
    }
  }
  assert.equal(ON_DISK.length, LANGUAGE_IDS.length - 1)
  const files = (id: string): [Record<string, string>, Record<string, string>] =>
    [readTable(join(ROOT, 'l10n', `bundle.l10n.${id}.json`)), readTable(join(ROOT, `package.nls.${id}.json`))]
  // 2.1 P5: a 2.1 key a language's list still names is skipped, and only there — German has every key, and a key on no list
  // without a value is a problem as before.
  // 2.1 P6 (a) (pinned and changed: the skip read the lists whatever PENDING_ALLOWED said → only while it is true): at the
  // join no list is on disk, and none may excuse a missing value — every key of the list is asked of every language.
  const skipped: string[] = []
  for (const id of ON_DISK) {
    const [bundle, nls] = files(id)
    const pending: ReadonlySet<string> = PENDING_ALLOWED ? pendingBundleKeys(id) : new Set<string>()
    for (const [where, key] of PRODUCT_NAMES_2_1) if (where === 'bundle' && pending.has(key) && typeof bundle[key] !== 'string') skipped.push(`${id}: ${key}`)
    assert.deepEqual(productNameProblems(id, bundle, nls, s.english, pending), [], id)
    assert.equal(nls.displayName, s.english.displayName, `${id}: the store name is not the English`)
  }
  assert.equal(pendingBundleKeys('de').size, 0)
  assert.equal(skipped.some((x) => x.startsWith('de: ')), false, skipped.join('\n'))
  if (!PENDING_ALLOWED) assert.deepEqual(skipped, [], 'at the join no language skips a key')
  const [deB, deN] = files('de')
  // 2.1 P6 (a) (pinned and changed: the last row → each of the two 2.1 rows).
  for (const [, newKey] of PRODUCT_NAMES_2_1_ONLY) {
    const noNew = { ...deB }
    delete noNew[newKey]
    assert.deepEqual(productNameProblems('de', noNew, deN, s.english), [`de: bundle ${J(newKey)} has no value`], 'a 2.1 key without a value on no list is caught')
  }
  // 2.1 P6 (a): the n=2 line's program translated (ru, transliterated) or dropped for a pronoun (ja) — caught by key and name.
  const claudeLine = PRODUCT_NAMES_2_1_ONLY[0][1]
  for (const [id, to] of [['ru', 'Клод Код'], ['ja', 'それ']] as const) {
    const [b, n] = files(id)
    assert.equal(productNameCount(b[claudeLine], 'Claude Code'), 1, `${id}: ${J(b[claudeLine])}`)
    const changed = b[claudeLine].split('Claude Code').join(to)
    assert.deepEqual(productNameProblems(id, { ...b, [claudeLine]: changed }, n, s.english),
      [`${id}: bundle ${J(claudeLine)} writes Claude Code 0 time(s), the English 1: ${J(changed)}`])
  }
  // A compound's hyphen and a particle of another script beside the name count; a name joined into a word does not.
  assert.equal(productNameCount('1 Gemini CLI-felvétel {0}', 'Gemini CLI'), 1)
  assert.equal(productNameCount('Gemini CLI는', 'Gemini CLI'), 1)
  assert.equal(productNameCount('GeminiCLI, Gemini-CLI', 'Gemini CLI'), 0)
  assert.equal(productNameCount('Geminis', 'Gemini'), 0)
  // The mutations: the name transliterated, the prose name translated, the name declined into a word, a manifest value
  // missing — each caught, by key and name.
  const card = PRODUCT_NAMES_2_0[0][1]
  const [ruBundle, ruNls] = files('ru')
  const ruCard = ruBundle[card].split('Gemini CLI').join('Джемини CLI')
  assert.deepEqual(productNameProblems('ru', { ...ruBundle, [card]: ruCard }, ruNls, s.english, pendingBundleKeys('ru')),
    ['Gemini CLI', 'Gemini'].map((name) => `ru: bundle ${J(card)} writes ${name} 0 time(s), the English 1: ${J(ruCard)}`))
  const cacheNote = 'counterfactual: cache reads at the input rate (Gemini bills no cache write)'
  const [jaBundle, jaNls] = files('ja')
  assert.ok(jaBundle[cacheNote].includes('Gemini'), 'ja writes the cache note without Gemini')
  const jaNote = jaBundle[cacheNote].split('Gemini').join('ジェミニ')
  assert.deepEqual(productNameProblems('ja', { ...jaBundle, [cacheNote]: jaNote }, jaNls, s.english, pendingBundleKeys('ja')),
    [`ja: bundle ${J(cacheNote)} writes Gemini 0 time(s), the English 1: ${J(jaNote)}`])
  const [deBundle, deNls] = files('de')
  const declined = deNls['config.geminiDir.description'].replace('Gemini CLI', 'Geminis')
  assert.equal(productNameProblems('de', deBundle, { ...deNls, 'config.geminiDir.description': declined }, s.english).length, 2)
  const noDir = { ...deNls }
  delete noDir['config.geminiDir.description']
  assert.deepEqual(productNameProblems('de', deBundle, noDir, s.english), ['de: nls "config.geminiDir.description" has no value'])
})

/**
 * 2.1.2, the join: the two sentences the patch added (the ledger's n=5 and n=6, both in the host part) in every language
 * beyond English. n=5 names the command by the language's own manifest title after "Token Pace: " — the reader is sent
 * to a command and must find it under that name —, keeps "VS Code" (German: „VS-Code-“ in a compound) and has its one {0} (the list of the items kept);
 * n=6 has its one {0} (the setting's id) and writes the setting value "poll" twice, as the English does.
 */
export const KEYS_2_1_2: readonly [string, string] = [
  'Not deleted, because another VS Code window reads and writes this data: {0}. Run "Token Pace: Clear Stored Data…" in that window.',
  'Token Pace makes no fetch of its own while {0} leaves out “poll”. Add “poll” to it to fetch from the provider.',
]

function problems212(id: string, bundle: Record<string, string>, nls: Record<string, string>): string[] {
  const out: string[] = []
  const [n5, n6] = KEYS_2_1_2
  const v5 = bundle[n5]
  const v6 = bundle[n6]
  if (typeof v5 !== 'string' || typeof v6 !== 'string') return [`${id}: a 2.1.2 key has no value`]
  const title = nls['command.clearStoredData.title']
  if (typeof title !== 'string' || !v5.includes(`Token Pace: ${title}`)) out.push(`${id}: n=5 does not name the command as the manifest does (${J(title)}): ${J(v5)}`)
  // German compounds it with hyphens („VS-Code-Fenster“); every other language writes the name with its space.
  if (!(id === 'de' ? /VS-Code|VS Code/ : /VS Code/).test(v5)) out.push(`${id}: n=5 does not keep VS Code: ${J(v5)}`)
  for (const [n, v] of [[5, v5], [6, v6]] as const) {
    if (v.split('{0}').length !== 2) out.push(`${id}: n=${n} does not hold {0} exactly once: ${J(v)}`)
  }
  if (v6.split('poll').length !== 3) out.push(`${id}: n=6 does not write poll twice: ${J(v6)}`)
  return out
}

test('2.1.2, the join: the two new sentences (the ledger\'s n=5 and n=6) in all 28 languages beyond English — n=5 names Clear Stored Data… by the language\'s own manifest title after "Token Pace: ", keeps VS Code and holds {0} once; n=6 holds {0} once and writes poll twice; a value that breaks one of these is named', () => {
  const all: string[] = []
  let read = 0
  for (const id of LANGUAGE_IDS) {
    if (id === 'en') continue
    all.push(...problems212(id, readTable(join(ROOT, 'l10n', `bundle.l10n.${id}.json`)), readTable(join(ROOT, `package.nls.${id}.json`))))
    read++
  }
  assert.equal(read, 28)
  assert.deepEqual(all, [])
  // The check itself: a translated command name, a dropped placeholder and a single poll are each named.
  const de = readTable(join(ROOT, 'l10n', 'bundle.l10n.de.json'))
  const deNls = readTable(join(ROOT, 'package.nls.de.json'))
  const [n5, n6] = KEYS_2_1_2
  assert.equal(problems212('de', { ...de, [n5]: de[n5].replace(deNls['command.clearStoredData.title'], 'Daten entfernen…') }, deNls).length, 1)
  assert.equal(problems212('de', { ...de, [n5]: de[n5].replace('{0}', '') }, deNls).length, 1)
  assert.equal(problems212('de', { ...de, [n6]: de[n6].replace('„poll“ hinzu', 'den Wert hinzu') }, deNls).length, 1)
  const gone = { ...de }
  delete gone[n6]
  assert.deepEqual(problems212('de', gone, deNls), ['de: a 2.1.2 key has no value'])
})
