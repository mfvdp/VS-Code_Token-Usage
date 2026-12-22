// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The dashboard webview's script — the only code in this repository that runs in a browser.
 *
 * It used to be a template string inside src/dashboard.ts, which meant the compiler never
 * saw a line of it: a typo, a wrong arity or a DOM property that does not exist survived
 * every gate and was found, if at all, in a real window. Here it is a module with its own
 * tsconfig (lib DOM, strict, no Node types), built by build.mjs and handed to the extension
 * bundle as text through the virtual module 'webview:script'. Nothing about the page
 * changed: it is still one nonced inline script, it still loads nothing from anywhere, and
 * it still declares its state and its renderers in the page's own scope.
 *
 * Two names it does not declare itself. `SRC_TITLE` and `SRC_IDS` belong to the provider
 * registry, and the registry is Node code (fs, os, path) that cannot be part of a browser
 * bundle; src/dashboard.ts writes them as two consts at the top of the same <script>, and
 * globals.d.ts beside this file declares them for the compiler — as it declares the page's
 * words (`L10N`, `LOCALE`), the language picker's flags (`FLAGS`, 1.9 A3b) and the agent tree's
 * limits, written there the same way.
 *
 * The view model arrives as JSON over postMessage. Its typed shape lives in src/viewModel.ts,
 * which this bundle cannot import for the same reason, and writing those three hundred fields
 * out a second time would be a second table to drift from the first — the very thing the
 * provider registry exists to prevent. So the payload keeps the only honest type it has on
 * this side of the wire (`Payload` below) and every renderer goes on guarding the fields it
 * reads, exactly as it did while it was a string. What the compiler is here for is the rest:
 * the DOM work, the control flow, the arithmetic and the arities.
 */

/**
 * A value that reaches this script untyped: a field of the posted view model, or a node off
 * an event that the helper it lands in only ever pokes at defensively. The one place in this
 * file that gives up a type — everything the compiler can check is checked.
 */
type Payload = any

const vscode = acquireVsCodeApi();
let vm: Payload = null;
let costLine = false;
/** Model chips beyond the first four, shown on request. Local: a chip is not a setting. */
let allModels = false;
/** 1.14 A5 rule 1: project chips beyond the first four, shown on request — local, as the model chips' fold is. */
let allProjects = false;
/** The range presets beyond today / 7d / 30d, shown on request. Local for the same reason. */
let allRanges = false;
/** The two date fields, opened by the "custom…" chip. Also local — the range itself is not. */
let showDates = false;
/** The day the drill panel was last scrolled to, so a refresh of the same day stays put. */
let shownDrill: string | null = null;
/** 1.9 A3: the language list is open — page-local; a provider fragment keeps it, a whole render closes it. */
let langOpen = false;
/** 1.9 A3.4: a language was chosen — the next whole render puts the focus back on the picker's button. */
let focusLanguageAfterRender = false;
/**
 * 1.13 A2 rule 1 (§0a.1): the direction the page is laid out in — its root's `dir`, which the host writes from the
 * words' language (`dir="rtl"` for Arabic, Hebrew and Persian) and a switch sets anew (`applyWords`). What the
 * stylesheet cannot mirror by itself reads it: the quota bars' marks (applyStyles), the room of an agent's figures
 * (fitAgentFigures), the tree's arrow keys (agentKeyMove). Exactly 'ltr' or 'rtl' (textDir).
 */
let DIR: 'ltr' | 'rtl' = typeof document !== 'undefined' && document.documentElement && document.documentElement.dir === 'rtl'
  ? 'rtl' : 'ltr';
/** 1.13 §0a.1: a direction the page takes — exactly 'ltr' or 'rtl', anything else none (a push's field, an option's). */
function textDir(v: unknown): 'ltr' | 'rtl' | null {
  return v === 'ltr' || v === 'rtl' ? v : null;
}
const esc = (s: unknown): string => String(s === null || s === undefined ? '' : s)
  .replace(/[&<>"']/g, c => (({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'} as Record<string, string>)[c]));
const post = (m: unknown): void => vscode.postMessage(m);

/**
 * 1.10 B5 rule 3 (forLead 5 e/f): a number stays with its unit. The space between a digit and a following `%`,
 * `min`, `h`, `d`, `s`, `m`, `K`, `M` or `G` — the unit ending where no letter follows — becomes a no-break space,
 * so a line never ends with the figure and starts with its unit (ko „2 min 전", zh-tw „54 %。", pl „96 % (…)"). For
 * the view model's sentences the page prints as text, after esc() — whose entities end in ';', never in a digit —
 * and never in a data-* value.
 */
const GLUE_RE = /(\d) (%|min|h|d|s|m|K|M|G)(?!\p{L})/gu;
/**
 * 1.12 D2 (1.11 Review 1 F4): a duration's parts stay together. After GLUE_RE, the space between a glued `<n> d|h|min|m`
 * and a following `<n> h|min|m|s` — the unit ending where no letter follows — becomes a no-break space too, so
 * "~18 h 46 min", "3 d 4 h" and "49 min 00 s" are each one unbreakable run (at 260 px the ja models' turn line broke
 * "~18 h" from "46 min"). A unit followed by a word ("5 h window", "5 m window") or a comma ("3 h, 4 min") is left
 * alone. Only the notation units d, h, min, m and s: the code writes the page's durations the same in every language
 * (stats.ts durationText, agentTreeBuild.ts spanText, time.ts relativeTime) and no bundle translates a duration's units.
 * 1.13 B6 (L6, §7a Q19): the prompt cache's countdown (promptCache.ts countdownText — "4 m 10 s", "1 h 2 m") writes
 * `m`, which joins both groups: its parts are one run too (1.12 left them apart).
 */
const DURATION_GLUE_RE = /(\d\u00a0(?:d|h|min|m)) (?=\d+\u00a0(?:h|min|m|s)(?!\p{L}))/gu;
function glue(html: string): string {
  return html.replace(GLUE_RE, '$1\u00a0$2').replace(DURATION_GLUE_RE, '$1\u00a0');
}

/**
 * 1.14 B5 (R-RLC-113-glue, §7a Q17): a label stays with its figure, in every language, by one rule of the code rather than a
 * no-break space each translation would have to write. The space after a label's colon — `:` or the full-width `：`, the
 * label ending in a letter or a closing bracket, a no-break or narrow no-break space before the colon allowed (French writes
 * one) — becomes a no-break space where a figure starts after it: an optional ~ ⚠ ≈ < > ≤ ≥, an optional currency sign, a
 * digit ("Files: 4", "الملفات: 4", "生成: 12:00"). A label before a word ("ratio: x") keeps its space.
 */
const LABEL_GLUE_RE = /([\p{L})][\u00a0\u202f]?[:\uff1a]) (?=[~\u26a0\u2248<>\u2264\u2265]?\p{Sc}?\d)/gu;
/**
 * 1.14 B5: a word stays with the figure in brackets after it — the space between a word's last letter and a `(` that opens
 * on a figure (LABEL_GLUE_RE's start) becomes a no-break space: "share (83 %)", "models (9) ▾", "الحصة (83 %)". A bracket
 * that opens on a word ("5 h (in 2h14m)") keeps its space, and so does a figure's unit, which is no word: after a glued
 * "10 s" or "4 min" ("cools in 4 m 10 s (1 h TTL)") the line may still break.
 */
const BRACKET_GLUE_RE = /(?<!\d\u00a0\p{L}{0,2})(\p{L}) (?=\([~\u26a0\u2248<>\u2264\u2265]?\p{Sc}?\d)/gu;
/**
 * 1.15 B1 rule 1 (R-RLR1-114-figure-noun-glue): a figure stays with the word after it — the space between a digit and a
 * letter becomes a no-break space ("older than 21 days", "0 spiky day(s)", "از 21 روز", "06:00 AM", "3 件"), in every
 * language, in logical order, before the figures are isolated. Only the one space after the figure: a run is a figure and one
 * word ("3 of 5 requests" joins "3 of" and "5 requests", the space between "of" and "5" stays), and a figure before a figure
 * ("2026-09-26 14:20"), a bracket or a sign keeps its space. A unit GLUE_RE glued has no plain space left to join. A figure
 * is a run without a letter (the lookbehind: from the text's start or a white space to the digit, no letter): an identifier
 * that ends in a digit — a session id, a model id (claude-haiku-3-5), a pseudonym (p:8f31c0a4e2b1) — keeps its space before
 * the next word (P3's after-run found "…9c0d token-pace" and a session id before "sub" glued into one run that tore).
 */
const FIGURE_NOUN_GLUE_RE = /(?<=(?:^|\s)[^\s\p{L}]*)(\d) (?=\p{L})/gu;
/**
 * 1.14 B5: the joins over a text as the reader gets it (decoded — no entity, no tag): each such space a no-break space.
 * 1.15 B1 rule 1: and a figure with the word after it (FIGURE_NOUN_GLUE_RE), after the two of 1.14.
 */
function glueLabelText(s: string): string {
  return s.replace(LABEL_GLUE_RE, '$1\u00a0').replace(BRACKET_GLUE_RE, '$1\u00a0').replace(FIGURE_NOUN_GLUE_RE, '$1\u00a0');
}
/** 1.14 B5: the label and the bracket joins alone — glueLabels gives them a narrower window before a text than the noun rule. */
function labelBracketText(s: string): string {
  return s.replace(LABEL_GLUE_RE, '$1\u00a0').replace(BRACKET_GLUE_RE, '$1\u00a0');
}
/**
 * 2.0 C4 (R-R1-115-glue-window, 1.15 Review 1 F3): the run a text ends with — everything after its last white space (all
 * of it when it has none; \s as FIGURE_NOUN_GLUE_RE's lookbehind reads it). glueLabels sets the previous element's run
 * before a text node for the noun rule, whose lookbehind needs the whole run to tell a figure (no letter) from an
 * identifier that ends in a digit; its last three characters did not ("…e123" read as "123"). Read back from the end, one
 * character at a time: linear in the run.
 */
function lastRun(s: string): string {
  let i = s.length;
  while (i > 0 && !/\s/.test(s[i - 1])) i--;
  return s.slice(i);
}
/**
 * 1.15 B1 rules 3–4 (R-P3-114-figure-after-word, §7a Q7): the page's words whose placeholder is a figure the word before it
 * names without a colon — `[key, placeholder]`. tr() makes the space before the listed placeholder in the template, in
 * whatever language the template is, a no-break space where a letter, a digit or a mark ends the word before it ("CV {0}",
 * „VK {0}", "ΣΜ {0}", "P90 {1}"); a template that puts the placeholder after a colon or elsewhere is left to LABEL_GLUE_RE
 * (el „ημέρες με αιχμή: {1}"). Before the arguments are filled in, so an argument's own spaces are never touched. A list, not
 * a class rule (an uppercase word before a figure): a figure after a word of a sentence ("used 45 %", "in 3 h") is an
 * ordinary place to break, and only a word that is the figure's label is listed — each row with its reason.
 */
const FIGURE_LABEL_KEYS: ReadonlyArray<readonly [string, string]> = [
  // The Activity line: "CV" (de „VK", el „ΣΜ", uk „КВ") is the coefficient of variation's name; ja and ko name the spiky
  // days before their count (ja „突出日 {1} 日", ko „급증일 {1}일").
  ['CV {0} · {1} spiky day(s)', '{0}'],
  ['CV {0} · {1} spiky day(s)', '{1}'],
  // A model's turn line: "P90" is the figure's name (1.12's P2-O2, the ja turn line at 260 px — every language's).
  ['Avg turn time {0} · P90 {1}', '{1}'],
  // The Activity stats line: each figure after the name of its count ("active 34" parted in ar, da, el, es, pl, pt-br, ro;
  // "streak" and "longest" the same line's names of the same kind), and the peak day after "peak" (en, ko, ru, uk, zh).
  ['streak {0} · longest {1} · active {2}', '{0}'],
  ['streak {0} · longest {1} · active {2}', '{1}'],
  ['streak {0} · longest {1} · active {2}', '{2}'],
  ['peak {0} ({1})', '{0}'],
  // The Hours line's peak hour after "peak", the Activity line's word.
  ['peak {0}:00 · {1} day(s)', '{0}'],
  // The Records section: the longest streak's count after its name (ru „Самая длинная серия 30 дн."). Not the peak day's
  // date after "Peak day": the card's name cell is a flex item that shrinks at 260 px, and the name glued to its day (a
  // .nobr run of ten characters) tore the word (P3's after-run: „Spitzen|tag", „Top|pdag" in de, da, fi, hu, id, nb, nl,
  // pl, sv and en) — apart, the line breaks between the two as before.
  ['Longest streak {0} day · {1} → {2}', '{0}'],
  ['Longest streak {0} days · {1} → {2}', '{0}'],
  ['Longest streak {0}', '{0}'],
  // The Data quality lines: the oldest sample's day after "oldest" (el, zh-cn, zh-tw), and the translations that name a
  // count before it where the English puts it first — ja „ファイル {1} 個", „日バケット {3}", „スナップショット {5} KB" (zh-tw
  // „快照 {5} KB"), „日単位 {1} d".
  ['Quota history {0} samples · {1} KB · oldest {2}', '{2}'],
  ['Roots: {0} · {1} file(s)', '{1}'],
  ['Coverage {0} → {1} · {2} hour / {3} day / {4} month buckets · snapshot {5} KB', '{3}'],
  ['Coverage {0} → {1} · {2} hour / {3} day / {4} month buckets · snapshot {5} KB', '{5}'],
  ['Retention {0} d hourly · {1} d daily · {2} d quota history', '{1}'],
  // The chart's caption: ko names the columns before their count („일별 막대 · 열 {0}개").
  ['daily bars · {0} columns', '{0}'],
  ['weekly bars · {0} columns', '{0}'],
];
/** 1.15 B1 rule 3: the listed placeholders of each key. */
const FIGURE_LABEL_AT: ReadonlyMap<string, readonly string[]> = FIGURE_LABEL_KEYS.reduce((m, [k, ph]) =>
  m.set(k, [...(m.get(k) || []), ph]), new Map<string, string[]>());
/** 1.15 B1 rule 3: a listed key's template with the space before its placeholder a no-break space after a word's last letter or digit. */
function glueFigureLabel(template: string, ph: string): string {
  let out = '';
  let from = 0;
  for (let i = template.indexOf(' ' + ph); i >= 0; i = template.indexOf(' ' + ph, i + 1)) {
    if (i > 0 && /[\p{L}\p{N}\p{M}]/u.test(template[i - 1])) {
      out += template.slice(from, i) + '\u00a0';
      from = i + 1;
    }
  }
  return out + template.slice(from);
}
/**
 * 1.14 B5: the two joins on what a render drew — every text node of `scope` (never an attribute, never a form control's or a
 * drawing's text: FIGURE_SKIP), in every language and direction, before the figures are isolated and anything is measured.
 * A pass over the drawn text rather than a glue() at each site: the pairs come from a score of sites and from the
 * translations themselves (Japanese writes "生成: {0}。" for "Generated {0}."), so no list of sites could hold them all. A
 * text reads the ends of the elements beside it: a label's space before an element that holds the figure ("Files: <span
 * class="nobr">4…"), a figure's space after an element that holds the label ("<b>Files:</b> 4").
 */
function glueLabels(scope: Payload): void {
  if (!scope || typeof scope.nodeType !== 'number') return;
  const texts: Payload[] = [];
  const stack: Payload[] = [scope];
  while (stack.length) {
    const n = stack.pop()!;
    if (n.nodeType === 3) { texts.push(n); continue; }
    if (n.nodeType !== 1 || FIGURE_SKIP.indexOf(String(n.tagName).toUpperCase()) >= 0) continue;
    const kids = n.childNodes || [];
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  for (const t of texts) {
    const s = typeof t.data === 'string' ? t.data : '';
    if (s.indexOf(' ') < 0) continue;
    const near = (e: Payload): string => (e && e.nodeType === 1 ? String(e.textContent || '') : '');
    const prev = near(t.previousSibling), after = near(t.nextSibling).slice(0, 4);
    // 2.0 C4: the label and bracket rules read the previous element's last three characters (a label in its own element:
    // "<b>Files:</b> 4"); the noun rule reads its whole last run (lastRun), since its lookbehind asks whether the figure's
    // run holds a letter — an identifier in its own element whose last three characters hold none ("<span>…e123</span>
    // sub") is no figure, and a figure in its own element ("<b>7</b> days") still is.
    const before = prev.slice(-3), run = lastRun(prev);
    const lb = labelBracketText(before + s + after).slice(before.length, before.length + s.length);
    const g = (run + lb + after).replace(FIGURE_NOUN_GLUE_RE, '$1\u00a0').slice(run.length, run.length + s.length);
    if (g !== s) t.data = g;
  }
}

/**
 * 1.14 B6 (R-RLC-113-lists, §7a Q18): items joined by the words' own list separator — the page's word '{0}, {1}' applied
 * pairwise (`a, b, c` = tr('{0}, {1}', tr('{0}, {1}', a, b), c)), as src/i18n.ts listOf joins the host's lists: Arabic and
 * Persian write '{0}، {1}', Chinese and Japanese may write '{0}、{1}'. One item as it is; none, ''. The items are escaped by
 * the caller, as every tr() argument is. Not Intl.ListFormat: its unit style drops the English comma, writes none in
 * Chinese, an "and" before every Arabic item and a U+200F in Persian.
 */
function listOf(items: readonly string[]): string {
  if (!items.length) return '';
  let out = items[0];
  for (let i = 1; i < items.length; i++) out = tr('{0}, {1}', out, items[i]);
  return out;
}

/**
 * 1.14 B5 rule 2 (R-RLC-113-glue, §7a Q17): a reading's age is one run — "2 min ago", „vor 2 min", "قبل 2 min", "לפני 2 min"
 * never part between the word and the figure. The quota card's, the context card's and the prompt-cache line's age (the
 * view model's ageText, at most ≈ 16 characters) in a .nobr span; the agents' ages have theirs since 1.5.
 */
function ageSpan(text: unknown): string {
  return '<span class="nobr">' + esc(text) + '</span>';
}

/**
 * 1.10 B5 rule 2 (forLead 5 b): an ISO day never breaks at its hyphen — every `2026-08-05` of an escaped text in a
 * `.nobr` span of its own (the class exists: a window label is one word to the reader, and so is a day).
 */
function days(html: string): string {
  return html.replace(/\d{4}-\d{2}-\d{2}/g, '<span class="nobr">$&</span>');
}

/**
 * 1.13 A3 rule 3, the page's half (§7a Q5): what one left-to-right unit of a right-to-left line is — the grammar
 * isolateFigures wraps by. Strings, so that a test reads them from the page's script as it stands (the script is
 * self-contained — build.mjs: no import, no export —, so the constant is reached as a global of the page's script, the
 * way the tests reach DIR): 1.13 P5 writes the host's FIGURE_RE (src/bidi.ts) from `figure`, and its test holds the two
 * to the same figures over the bar fixture's texts. In the order the page tries them at a position:
 *   range   an ISO day to an ISO day written with → (a range the host built: one unit, read left to right; with ←, the
 *           right-to-left range rangeArrow and an RTL translation write, each day is a unit and the arrow the line's)
 *   day     an ISO day, 2026-08-05 (European digits after an Arabic letter are Arabic numbers to the bidi algorithm,
 *           and a hyphen does not join those: 05-08-2026 without it)
 *   clock   14:20, 14:20:05, 2:05 PM — the weekday before it is a word of the language's and stays outside
 *   money   a money figure with its currency, either side of it (~$5.33, ~<$0.01, 12.50 US$, € 12.50) — the marks the
 *           formatter writes around it in Arabic, Hebrew and Persian (U+200E, U+200F, U+061C) belong to the figure and
 *           are left out of the unit, whose own dir does their work
 *   figure  A3 rule 3: an optional ~, ⚠ or ≈ and its space (the page's also < > ≤ ≥ after it — "<1 %"), a sign,
 *           a number (0–9 with . , and the no-break spaces), its unit — %, K, M, G, h, d, min, m, s, and ms (the details'
 *           keepFigures) — after an optional space, and a duration's further parts (~18 h 46 min, 3 d 4 h, 4 m 10 s,
 *           2h14m, 22 %, -13%, ≈176.5K, ⚠ 3.2M)
 *   name    Latin words and identifiers — a model id (claude-haiku-3-5 whole: never a name and a figure 3-5), a project,
 *           session, tool or provider name, a path (~/.claude), a host name, a setting's key, a product name of several
 *           words (Claude Code, Visual Studio Code), a price's unit ($/1M); words next to each other are one unit, as
 *           they are one left-to-right run for the bidi algorithm; a unit only with a space, a connector (- . : / @ _) or
 *           a path's ~/ in it — a single word is one left-to-right run already, and is passed over whole (P90, max20
 *           keep their digits)
 * A unit stands between two characters that are neither a letter nor a digit (`edge`).
 */
const FIGURE_GRAMMAR = {
  edge: '(?<![\\p{L}\\p{N}_])',
  end: '(?![\\p{L}\\p{N}])',
  space: '[ \\u00a0\\u202f]',
  range: '\\d{4}-\\d{2}-\\d{2}[ \\u00a0]?\\u2192[ \\u00a0]?\\d{4}-\\d{2}-\\d{2}',
  day: '\\d{4}-\\d{2}-\\d{2}',
  clock: '\\d{1,2}:\\d{2}(?::\\d{2})?(?:[ \\u00a0\\u202f]?(?:AM|PM|am|pm))?',
  money: '(?:[~\\u26a0\\u2248][ \\u00a0]?)?<?[\\u200e\\u200f\\u061c]*(?:(?:[A-Z]{1,3})?\\p{Sc}[ \\u00a0\\u202f]?[\\u200e\\u200f\\u061c]*\\d+(?:[.,\\u00a0\\u202f]\\d+)*'
    + '|\\d+(?:[.,\\u00a0\\u202f]\\d+)*[ \\u00a0\\u202f]?[\\u200e\\u200f\\u061c]*(?:[A-Z]{1,3})?\\p{Sc})',
  figure: '(?:[~\\u26a0\\u2248][ \\u00a0\\u202f]?)?(?:[<>\\u2264\\u2265][ \\u00a0\\u202f]?)?[+\\-\\u2212\\u00b1]?\\d+(?:[.,\\u00a0\\u202f]\\d+)*'
    + '(?:[ \\u00a0\\u202f]?(?:%|K|M|G|min|ms|h|d|m|s)(?!\\p{L})(?:[ \\u00a0\\u202f]?\\d+[ \\u00a0\\u202f]?(?:min|ms|h|m|s)(?!\\p{L}))*)?',
  name: '(?:[~\\p{Sc}]?\\/\\.?|\\.)?[A-Za-z0-9_]*[A-Za-z][A-Za-z0-9_]*(?:[\\-.:\\/@]+[A-Za-z0-9_]+)*'
    + '(?:[ \\u00a0](?:[~\\p{Sc}]?\\/\\.?|\\.)?[A-Za-z0-9_]*[A-Za-z][A-Za-z0-9_]*(?:[\\-.:\\/@]+[A-Za-z0-9_]+)*)*',
};
/** 1.13 A3 rule 3: the grammar as one pattern, its kinds as named groups (FIGURE_GRAMMAR). */
const FIGURE_RUN = new RegExp(FIGURE_GRAMMAR.edge + '(?:(?<range>' + FIGURE_GRAMMAR.range + ')|(?<day>' + FIGURE_GRAMMAR.day
  + ')|(?<clock>' + FIGURE_GRAMMAR.clock + ')|(?<money>' + FIGURE_GRAMMAR.money + ')|(?<figure>' + FIGURE_GRAMMAR.figure
  + ')|(?<name>' + FIGURE_GRAMMAR.name + '))' + FIGURE_GRAMMAR.end, 'gu');
/** 1.13 A3 rule 3: a name is a unit only with a space, a connector or a path's ~ in it (FIGURE_GRAMMAR `name`). */
const FIGURE_NAME_UNIT = /[ \u00a0\-.:/@_~]/;
/** 1.13 A3 rule 3: the formatter's bidi marks around a money figure (money(), src/render.ts), left out of the unit. */
const FIGURE_MARKS = /[\u200e\u200f\u061c]/g;
/**
 * 1.13 A3 rule 3: a unit up to this many characters keeps to one line (`.fig` — no break inside it, the whole unit
 * moves to the next line); a longer one — an agent's id, a long path — may break where the text around it may, so that
 * it never widens the page (the body's overflow-wrap).
 */
const FIGURE_WHOLE_MAX = 24;
/** 1.13 A3 rule 3: the elements whose text is not the page's words to lay out — code, a form control's, a drawing's. */
const FIGURE_SKIP = ['SCRIPT', 'STYLE', 'TEXTAREA', 'OPTION', 'SELECT', 'INPUT', 'TITLE', 'SVG'];

/**
 * 1.13 A3 rule 3, the page's half (§7a Q5, A2 rule 1): in a right-to-left page, every figure, ISO day, clock, money figure
 * and inserted identifier or name of the page's texts (FIGURE_RUN) becomes one left-to-right unit — a
 * `<span class="fig" dir="ltr">` of its own, made by the DOM API around the text it was (never a markup string, never in
 * an attribute or an aria value: text nodes alone), so that "~18 h 46 min" reads as the English page shows it and
 * claude-haiku-3-5 stays one word, where the bidi algorithm alone lays out "min 46 h 18~". Run after every render (the
 * whole page, a section, a section put back, the open language list) and after every text the page writes itself (the
 * live clocks, the Prompts section's lines, the sparkline's label: setText), before the fits measure. Nothing in a
 * left-to-right page (DIR), nothing inside a box laid out left to right (a kept chart box, a picker's own name, a unit
 * made before — an element whose `dir` is ltr), nothing of code, a form control or an SVG drawing; a text inside a kept
 * box that carries the page's direction (the sparkline's label, the grid's weekdays) is the page's words again. The DOM
 * is never reordered — the characters stay in their logical order, a screen reader reads the same text —, and the
 * formatter's marks around a money figure are left out of its unit (the unit's dir does what they did).
 */
function isolateFigures(scope: Payload): void {
  if (DIR !== 'rtl' || !scope || typeof scope.nodeType !== 'number' || typeof document.createElement !== 'function') return;
  // The direction the scope stands in: its own `dir` or its nearest ancestor's below the root element — the root's is
  // DIR, the page's.
  let rtl = true;
  for (let x = scope; x && x.nodeType === 1 && x !== document.documentElement; x = x.parentNode) {
    const d = typeof x.getAttribute === 'function' ? textDir(x.getAttribute('dir')) : null;
    if (d) { rtl = d === 'rtl'; break; }
  }
  const texts: Payload[] = [];
  const stack: Array<[Payload, boolean]> = [[scope, rtl]];
  while (stack.length) {
    const [n, on] = stack.pop()!;
    if (n.nodeType === 3) { if (on) texts.push(n); continue; }
    if (n.nodeType !== 1 || FIGURE_SKIP.indexOf(String(n.tagName).toUpperCase()) >= 0) continue;
    const d = typeof n.getAttribute === 'function' ? textDir(n.getAttribute('dir')) : null;
    // 1.14 A5 rule 5: a project's name or pseudonym (projectName's span) is one unit whole — the grammar's `name` kind
    // would leave a connector it starts or ends with outside ("_-app", "@scope", "build-"), and the page knows the
    // label's extent: the span itself becomes the unit, by the DOM API, its text untouched.
    if (on && !d && typeof n.className === 'string' && /(?:^| )pname(?: |$)/.test(n.className) && typeof n.setAttribute === 'function') {
      const label = String(n.textContent || '');
      n.setAttribute('dir', 'ltr');
      n.className = label.length > FIGURE_WHOLE_MAX ? 'pname fig long' : 'pname fig';
      continue;
    }
    const next = d ? d === 'rtl' : on;
    const kids = n.childNodes || [];
    for (let i = kids.length - 1; i >= 0; i--) stack.push([kids[i], next]);
  }
  for (const t of texts) isolateText(t);
}

/** 1.13 A3 rule 3: one text node of a right-to-left line, its units each wrapped (isolateFigures). */
function isolateText(t: Payload): void {
  const s = typeof t.data === 'string' ? t.data : '';
  const parent = t.parentNode;
  if (!parent || !/\d|[A-Za-z]/.test(s)) return;
  const out: Payload[] = [];
  let last = 0;
  FIGURE_RUN.lastIndex = 0;
  for (let m = FIGURE_RUN.exec(s); m !== null; m = FIGURE_RUN.exec(s)) {
    const g = m.groups || {};
    if (g.name !== undefined && !FIGURE_NAME_UNIT.test(m[0])) continue;
    const unit = m[0].replace(FIGURE_MARKS, '');
    if (m.index > last) out.push(document.createTextNode(s.slice(last, m.index)));
    const span = document.createElement('span');
    span.className = unit.length > FIGURE_WHOLE_MAX ? 'fig long' : 'fig';
    span.setAttribute('dir', 'ltr');
    span.appendChild(document.createTextNode(unit));
    out.push(span);
    last = m.index + m[0].length;
  }
  if (!out.length) return;
  if (last < s.length) out.push(document.createTextNode(s.slice(last)));
  for (const x of out) parent.insertBefore(x, t);
  parent.removeChild(t);
}

/** 1.13 A3 rule 3: a text the page writes itself (a live clock, a line of the Prompts section), its units isolated. */
function setText(el: Payload, text: string): void {
  el.textContent = text;
  glueLabels(el);
  isolateFigures(el);
}

/**
 * 1.13 A2 rule 1 (§7a Q1): the page's direction on a text inside a box kept left to right — the sparkline's label, the
 * weekday grid's weekdays, a chart mark whose tooltip is a sentence: ' dir="rtl"' in a right-to-left page, nothing in a
 * left-to-right one (the box's own direction is the page's there).
 */
function pageDir(): string {
  return DIR === 'rtl' ? ' dir="rtl"' : '';
}

/**
 * 1.13 A2 (§7c P3's list, Review 1 F1's page half): the arrow of the page's own two date ranges — the filter bar's
 * caption and a budget card's period —, pointing the way the line reads: → left to right, ← right to left (the
 * translations' ranges carry the translation's arrow, T4; the host-built ones — a custom range's label, the totals'
 * tooltip — take theirs from the host, 1.13 P5).
 */
function rangeArrow(): string {
  return DIR === 'rtl' ? ' ← ' : ' → ';
}

/**
 * The page's own words, in the reader's language.
 *
 * Everywhere else in this repository a string goes through `t()` from src/i18n.ts. That
 * module is Node code and a webview has no module loader, so src/dashboard.ts builds one
 * dictionary with `t()` at render time and writes it in front of this module as `L10N` — the
 * same trick the provider registry's two consts use. A string is looked up by its English
 * text and falls back to it, which is why an English build needs no dictionary at all and why
 * a key nobody translated reaches the reader in English rather than blank.
 *
 * `{0}`, `{1}`, … are filled from the arguments and a translation may reorder them; every
 * argument is escaped by its caller, because what comes back is concatenated into markup.
 * The values themselves carry no markup — test/dashboard.test.ts holds the dictionary to it.
 */
function tr(key: string, ...args: Array<string | number>): string {
  const own = word(L10N, key) || key;
  // 1.15 B1 rule 3: a listed key's label stays with its figure (FIGURE_LABEL_KEYS), in the template before it is filled.
  const listed = FIGURE_LABEL_AT.get(key);
  const template = listed ? listed.reduce(glueFigureLabel, own) : own;
  if (!args.length) return template;
  return template.replace(/\{(\d+)\}/g, (m: string, i: string) => {
    const a = args[Number(i)];
    return a === undefined ? m : String(a);
  });
}

/**
 * 2.1.1 audit A5-3: markup as text — the five entities esc() writes undone. The host escapes every word of the page once
 * (tr() gives markup: an apostrophe of a translation is `&#39;`), so a word for a text node (setText, a field's message) or
 * for a sentence the caller escapes whole with its data is `plain(tr(…))`, its data arguments passed through esc() so the
 * whole markup is escaped alike — where tr()'s markup was escaped a second time the reader saw `dell&#39;intervallo`.
 */
function plain(markup: string): string {
  return markup.replace(/&(lt|gt|quot|#39|amp);/g, (_m: string, e: string) =>
    (({ lt: '<', gt: '>', quot: '"', '#39': "'", amp: '&' } as Record<string, string>)[e]));
}

function pct(v: unknown): number { return Math.max(0, Math.min(100, Number(v) || 0)); }

/**
 * A bar with its marks. the gap flag paints the pace gap into it — the fill beyond the elapsed
 * marker darker, the track between the fill and the marker a stronger grey — and is only asked for by
 * a quota window that has a clock and a limit to compare against: a window that has just
 * reset, or one with no limit, has no gap to show. The marker itself never moves.
 */
function bar(percent: number, cls: string, elapsed: number | null | undefined,
             forecastEnd: number | null | undefined, aria: Payload, gap?: boolean): string {
  // Every value from the payload is escaped or coerced before it becomes markup — the class
  // and the aria numbers included, however enum-like they look in the view model.
  const c = esc(cls);
  const max = aria && Number.isFinite(Number(aria.max)) ? Number(aria.max) : 100;
  const now = aria && Number.isFinite(Number(aria.now)) ? Math.round(Number(aria.now)) : Math.round(percent);
  let h = '<div class="track" role="progressbar" aria-valuemin="0" aria-valuemax="'
    + max + '" aria-valuenow="' + now
    + '" aria-valuetext="' + esc(aria ? aria.text : '') + '">'
    + '<div class="fill ' + c + '" data-w="' + pct(percent).toFixed(2) + '"></div>';
  const clock = elapsed !== null && elapsed !== undefined;
  if (clock && gap) {
    const p = pct(percent), e = pct(elapsed);
    if (p > e) {
      h += '<span class="fill over ' + c + '" data-x="' + e.toFixed(2) + '" data-w="'
        + (p - e).toFixed(2) + '" title="' + tr('used beyond the elapsed share') + '"></span>';
    } else if (e > p) {
      h += '<span class="slack" data-x="' + p.toFixed(2) + '" data-w="' + (e - p).toFixed(2)
        + '" title="' + tr('elapsed share not yet used') + '"></span>';
    }
  }
  if (clock) {
    h += '<i class="mark" data-x="' + pct(elapsed).toFixed(2) + '" title="'
      + tr('time elapsed in this window') + '"></i>';
  }
  if (forecastEnd !== null && forecastEnd !== undefined) {
    h += '<i class="mark fc" data-x="' + pct(forecastEnd).toFixed(2) + '" title="'
      + tr('projected at the reset') + '"></i>';
  }
  return h + '</div>';
}

/** The pace levels a sparkline segment can wear; anything else keeps the provider colour. */
var SPARK_LEVELS = ['ok', 'warn', 'warn2', 'error'];

/** One reading placed on the box: the geometry the renderer and the hover both read. */
interface SparkPoint {
  x: number; y: number; t: number; r: number | null;
  level: string; reset: boolean; label: string;
}

/** A slotted spark's box and its readings, in viewBox units. */
interface SparkGeom {
  W: number; H: number; xAt: (t: unknown) => number | null; pts: SparkPoint[];
}

/** One stroke of a spark: a run of coordinates in one class, or the class-less drop. */
interface SparkSeg { cls: string; neutral: boolean; coords: string[] }

function sparkLevel(pt: Payload): string {
  return SPARK_LEVELS.indexOf(pt.level) >= 0 ? pt.level : '';
}

/** True when there is a line to draw: two array values, or one point of a slotted spark. */
function hasSpark(s: Payload): boolean {
  if (Array.isArray(s)) return s.length > 1;
  return !!(s && Array.isArray(s.points) && s.points.length > 0);
}

/**
 * The geometry of a slotted spark, shared by the renderer and the hover so the two never
 * place a reading differently: x is time, one unit per 15-minute slot from the grid's start,
 * y the inverted percentage on a box 100 high. A payload without the grid's bounds, or a
 * point without its time, falls back to the slot index — the same axis in whole slots. Null
 * when there is nothing to draw.
 */
function sparkGeometry(spark: Payload): SparkGeom | null {
  if (!spark || !Array.isArray(spark.points)) return null;
  const W = Number(spark.slots);
  if (!(W > 0)) return null;
  const from = Number(spark.from), to = Number(spark.to);
  const scale = Number.isFinite(from) && Number.isFinite(to) && to > from ? W / (to - from) : null;
  const xAt = (t: unknown) => scale !== null && Number.isFinite(Number(t)) ? (Number(t) - from) * scale : null;
  const pts: SparkPoint[] = [];
  for (const pt of spark.points) {
    if (!pt || !Number.isFinite(Number(pt.i)) || !Number.isFinite(Number(pt.p))) continue;
    const x = xAt(pt.t);
    const r = pt.r !== null && pt.r !== undefined && Number.isFinite(Number(pt.r)) ? Number(pt.r) : null;
    pts.push({
      x: x === null ? Math.round(Number(pt.i)) : x, y: 100 - pct(pt.p), t: Number(pt.t), r: r,
      level: sparkLevel(pt), reset: !!pt.reset, label: typeof pt.label === 'string' ? pt.label : '',
    });
  }
  return pts.length ? { W: W, H: 100, xAt: xAt, pts: pts } : null;
}

/**
 * Seven days of one window, time-proportional: the viewBox is one unit per 15-minute slot,
 * so a stretch without readings is exactly as wide as the time it covers — and the line is
 * drawn straight across it, from the last reading before to the first one after. Consecutive
 * points become polylines, split wherever the pace level changes: the stroke between two
 * points wears the level of the later one. Into a point the view model marked as one the
 * window turned over before, the line holds the old value in the old level up to the moment
 * the old window ended, drops there vertically in a neutral two-point stroke to the new
 * value, and continues from it. A single reading is the round-cap hairline. Percentages
 * above 100 sit on the top edge rather than leaving the box. The ref names the provider and
 * the window the spark belongs to, so the hover can find its readings in the view model
 * again. A plain array (the KPI sparks) takes the older renderer.
 */
function sparkSvg(spark: Payload, ref?: { src: Payload; win: Payload }): string {
  if (Array.isArray(spark)) return sparkArraySvg(spark);
  const g = sparkGeometry(spark);
  if (!g) return '';
  const W = g.W, H = g.H, pts = g.pts;
  const num2 = (v: number) => String(Math.round(v * 100) / 100);
  const at = (x: number, y: number) => num2(x) + ',' + y.toFixed(1);
  let body = '';
  if (pts.length === 1) {
    const cls = pts[0].level;
    body = '<path class="pt' + (cls ? ' ' + cls : '') + '" d="M' + num2(pts[0].x) + ' '
      + pts[0].y.toFixed(1) + 'h.01"/>';
  } else {
    // One stroke per pair of neighbours, wearing the level of the later point, so equal
    // neighbours share a polyline. The neutral drop stands alone: nothing joins it, and the
    // coloured run starts again after it.
    const segs: SparkSeg[] = [];
    const add = (cls: string, neutral: boolean, a: string, b: string) => {
      const last = segs.length ? segs[segs.length - 1] : null;
      if (last && !last.neutral && !neutral && last.cls === cls) last.coords.push(b);
      else segs.push({ cls: cls, neutral: neutral, coords: [a, b] });
    };
    for (let k = 1; k < pts.length; k++) {
      const prev = pts[k - 1], s = pts[k];
      if (!s.reset) { add(s.level, false, at(prev.x, prev.y), at(s.x, s.y)); continue; }
      // The window turned over between the two readings. Where the old one ended is its
      // announced reset when that lies between them — the clock of the last reading before
      // the turn, so the drop stands where the window ended, not where VS Code happened to
      // be open again — and otherwise the new reading's own x. The drop ends at the new
      // reading's value, never at a 0 nobody measured (a rolling window ends above it); the
      // tail is left out when the drop already stands at the reading.
      const known = prev.r !== null && prev.t < prev.r && prev.r <= s.t ? g.xAt(prev.r) : null;
      const xDrop = known === null ? s.x : known;
      add(prev.level, false, at(prev.x, prev.y), at(xDrop, prev.y));
      add('', true, at(xDrop, prev.y), at(xDrop, s.y));
      if (num2(xDrop) !== num2(s.x)) add(s.level, false, at(xDrop, s.y), at(s.x, s.y));
    }
    for (const sg of segs) {
      body += '<polyline' + (sg.cls ? ' class="' + sg.cls + '"' : '') + ' points="'
        + sg.coords.join(' ') + '"/>';
    }
  }
  // The rectangle is the pointer's target — see the stylesheet — and lies over the strokes;
  // the empty path after it is the marker of the hovered reading, given its one coordinate
  // by the script (no element is created at hover time). The svg itself can take the focus:
  // the readings are stepped through with the arrow keys, and the label names what a screen
  // reader cannot see.
  const overlay = '<rect class="ov" x="0" y="0" width="' + W + '" height="' + H + '"/>'
    + '<path class="hov"/>';
  const names = ref ? ' data-src="' + esc(ref.src) + '" data-win="' + esc(ref.win) + '"' : '';
  const aria = typeof spark.aria === 'string' && spark.aria ? spark.aria : tr('quota sparkline, 7 days');
  // 1.13 A2 rule 1 (§7a Q1): a chart kept left to right — the box's own dir; its label, words, in the page's (pageDir).
  return '<div class="sparkbox" dir="ltr"><svg class="spark q" viewBox="0 0 ' + W + ' ' + H + '" '
    + 'preserveAspectRatio="none" role="img" tabindex="0" aria-label="' + esc(aria) + '"' + names + '>'
    + body + overlay + '</svg><div class="pop" role="tooltip" aria-live="polite"' + pageDir() + ' hidden></div></div>';
}

/** A list of 0..100 values evenly spaced, with -1 for a break: the KPI sparks. */
function sparkArraySvg(values: number[]): string {
  const n = values.length;
  if (!n) return '';
  const W = 100, H = 20;
  const segs: string[][] = []; let cur: string[] = [];
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (v < 0) { if (cur.length) segs.push(cur); cur = []; continue; }
    const x = n <= 1 ? W / 2 : (i / (n - 1)) * W;
    const y = H - (pct(v) / 100) * H;
    cur.push(x.toFixed(1) + ',' + y.toFixed(1));
  }
  if (cur.length) segs.push(cur);
  const body = segs.map(s => s.length === 1
    ? '<path class="pt" d="M' + s[0].split(',')[0] + ' ' + s[0].split(',')[1] + 'h.01"/>'
    : '<polyline points="' + s.join(' ') + '"/>').join('');
  return '<svg class="spark" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" '
    + 'aria-hidden="true">' + body + '</svg>';
}

// -- words ------------------------------------------------------------------

/** The provider titles and ids are the registry's, written in front of this module
 *  by src/dashboard.ts and declared in globals.d.ts — see the file header. */

/**
 * An own-property lookup with a string result. A bare map[key] answers "constructor" with a
 * function, and a stray key must never turn into markup.
 */
function word(map: Record<string, string>, key: string): string {
  return typeof map[key] === 'string' ? map[key] : '';
}

/** The provider as the reader knows it; an unknown source keeps whatever it is called. */
function srcName(source: Payload): string {
  return word(SRC_TITLE, source) || String(source === null || source === undefined ? '' : source);
}

/**
 * "5 h" alone is ambiguous the moment both providers have one. The title goes in front of
 * every window label that stands on its own — cards, list items, table rows — and each part
 * is its own unbreakable span, so a 300 px sidebar breaks such a heading at the separator
 * rather than between the "7" and the "d" of the label itself.
 */
function srcLabel(source: Payload, label: Payload): string {
  const l = label === null || label === undefined ? '' : String(label);
  const t = word(SRC_TITLE, source);
  const parts: string[] = [];
  if (t) parts.push(t);
  if (l) parts.push(l);
  return parts.map(p => '<span class="nobr">' + esc(p) + '</span>').join(' · ');
}

/**
 * The window states in words, for the fallback below and nowhere else. Built on the call
 * rather than kept as a table, because the words are the reader's language and a table would
 * be translated once, at load. It has no fallback of its own on purpose — an unknown state
 * prints nothing rather than leaking an identifier into the sentence — and "resetDue" is
 * deliberately absent from it: the reset line is the one place that says a window has reset,
 * and a card that said it twice, once in its header and once beside the verdict, is what this
 * pair of helpers exists to prevent.
 */
function displayWords(): Record<string, string> {
  return {
    normal: '', exhausted: tr('exhausted'), overflow: tr('over the limit'),
    unlimited: tr('unlimited'), limitReached: tr('limit reached'),
  };
}

/**
 * resetLine and stateText are worded once, in the view model, so this card, the QuickPick
 * and the markdown view cannot say the same window differently. The two functions below are
 * only the fallback for a payload from a build that predates those fields; they follow the
 * same rules and say nothing the view model would not.
 */
function fbResetLine(w: Payload): string {
  const due = tr('reset due');
  if (w.display === 'resetDue') return due;
  const r = w.reset === null || w.reset === undefined ? '' : String(w.reset);
  if (!r) return '';
  // A reset text that already says the window has reset is a sentence, not a duration; a
  // clock time ("14:20", "2:05 PM") takes the absolute wording, a countdown the relative one.
  if (r.indexOf(due) >= 0) return r;
  return /\d:\d\d/.test(r) ? tr('resets at {0}', r) : tr('resets {0}', r);
}

function fbStateText(w: Payload): string {
  const s = word(displayWords(), w.display);
  if (!s) return '';
  const said = w.verdict && typeof w.verdict.text === 'string' ? w.verdict.text : '';
  return said.toLowerCase().indexOf(s) >= 0 ? '' : s;
}

/** A string the view model carries, or the fallback when this payload has none. */
function orElse(value: Payload, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

// -- controls ---------------------------------------------------------------

/** Chips beyond this many are folded away; four is what fits a sidebar on one line. */
const MODEL_CHIPS = 4;
/** 1.14 A5 rule 1: the Projects row folds beyond as many chips as the Models row does. */
const PROJECT_CHIPS = 4;
/** The ranges that are always on the bar. The rest are one chip away. */
const RANGE_CHIPS = ['today', '7d', '30d'];

/**
 * The two icons the bar draws. Inline SVG on purpose: the page loads nothing from anywhere,
 * so an icon font is not an option — and a glyph typed into the markup would end up in the
 * copied text of the page.
 */
const ICON_REFRESH = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">'
  + '<path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" d="M11.2 4.2A5 5 0 0 1 6.8 12.9"/>'
  + '<path fill="currentColor" d="M5.5 12.3L6.4 14.6L7.2 11.1Z"/>'
  + '<path fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" d="M4.8 11.8A5 5 0 0 1 9.2 3.1"/>'
  + '<path fill="currentColor" d="M10.5 3.7L9.6 1.4L8.8 4.9Z"/></svg>';
const ICON_GEAR = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">'
  + '<path fill="currentColor" fill-rule="evenodd" d="M14.8 6.4L14.8 9.6L12.9 9.6L12.5 10.3'
  + 'L13.9 11.7L11.7 13.9L10.3 12.5L9.6 12.9L9.6 14.8L6.4 14.8L6.4 12.9L5.7 12.5L4.3 13.9'
  + 'L2.1 11.7L3.5 10.3L3.1 9.6L1.2 9.6L1.2 6.4L3.1 6.4L3.5 5.7L2.1 4.3L4.3 2.1L5.7 3.5'
  + 'L6.4 3.1L6.4 1.2L9.6 1.2L9.6 3.1L10.3 3.5L11.7 2.1L13.9 4.3L12.5 5.7L12.9 6.4Z'
  + 'M5.7 8A2.3 2.3 0 1 0 10.3 8A2.3 2.3 0 1 0 5.7 8Z"/></svg>';

/** The gear that opens the settings this section is made of. */
function gear(key: string): string {
  const label = tr('Settings for this section');
  return '<button class="gear" data-act="sectionSettings" data-key="' + esc(key)
    + '" aria-label="' + label + '" title="' + label + '">'
    + ICON_GEAR + '</button>';
}

/**
 * A range preset as the chip says it. The ids that are already a figure — "7d", "30d" — read
 * the same in every language; the rest are words. An id this build does not know keeps its
 * own name: a chip nobody can read is still a range the reader can leave.
 * 1.12 D3: every word is an English word key — the English page has no bundle, so a key that was
 * the id itself ("thisWeek") was printed as the id. The ids stay the ids the extension parses.
 */
function presetLabel(preset: Payload): string {
  const p = String(preset === null || preset === undefined ? '' : preset);
  const words: Record<string, string> = {
    today: plain(tr('today')), yesterday: plain(tr('yesterday')), thisWeek: plain(tr('week to date')),
    thisMonth: plain(tr('month to date')), lastMonth: plain(tr('last month')), year: plain(tr('year')), all: plain(tr('all')),
  };
  // 2.1.1 audit A5-3: the words as text (plain(tr(…))), escaped once with the id they fall back to.
  return esc(word(words, p) || p);
}

/**
 * 1.7 F1: which provider the switch shows — the view model's `provider`, `all` or a provider of the
 * registry. A payload without it (a build before the switch) or with a value this page does not
 * know shows every provider, the page as it was.
 */
function providerShown(): string {
  const p = vm && typeof vm.provider === 'string' ? vm.provider : 'all';
  return p === 'all' || SRC_IDS.indexOf(p) >= 0 ? p : 'all';
}

/**
 * 1.7 F1: the provider switch — the page's first block, above the notices and the quota cards,
 * because it governs every section below it (§7a Q2). One toggle button per provider of the
 * registry, in its order and by its title — the page's one name for a provider (§7a Q1) —, then
 * All; exactly one pressed, the one the view model shows. A labelled group whose buttons are stops
 * of the Tab key like every chip of the page; a click on the pressed one asks for nothing (act). A
 * third provider in the registry is a fourth button without a line of this changing. View state:
 * the host keeps the choice (`ui.providers`) and pushes the page below the switch again.
 */
function sProvider(): string {
  const shown = providerShown();
  const views: string[] = SRC_IDS.slice();
  views.push('all');
  // 1.9 A3.1: one top row — the switch's group as it was, and the language picker at the row's end,
  // outside the group: the group keeps exactly the switch's buttons.
  return '<div class="top"><div class="pv" role="group" aria-label="' + tr('Providers') + '">'
    + views.map((s) => '<button data-act="providerView" data-src="' + esc(s) + '" aria-pressed="' + (shown === s) + '">'
      + (s === 'all' ? tr('All') : esc(srcName(s))) + '</button>').join('')
    + '</div>' + sLanguage() + '</div>';
}

/**
 * 2.0 §3 B12 rule 2 (§7a Q10): the page's accent follows the switch — while it shows one provider the document's root
 * carries `data-provider="<id>"` and the stylesheet's `:root[data-provider]` rules give `--accent` that provider's hue;
 * under All the attribute is gone and the accent is the page's blue. Set wherever the page is drawn from a model that
 * names the view (a whole render, a fragment), so the colour never lags the pressed button. A document without the
 * attribute API (a test's stand-in) is left alone.
 */
function markProvider(): void {
  const root = typeof document !== 'undefined' ? document.documentElement : null;
  if (!root || typeof root.setAttribute !== 'function' || typeof root.removeAttribute !== 'function') return;
  const shown = providerShown();
  if (shown === 'all') root.removeAttribute('data-provider');
  else root.setAttribute('data-provider', shown);
}

// -- 1.9 A3: the language picker ----------------------------------------------

/**
 * The picker's part of the view model (`ViewModel.language`), or null for a payload from a build before
 * it — the page then draws no picker rather than one that could say something wrong.
 */
function languageModel(): Payload | null {
  const l = vm ? vm.language : null;
  return l && typeof l === 'object' && Array.isArray(l.options) ? l : null;
}

/**
 * A flag's markup — src/flags.ts's drawings, written in front of this module (`FLAGS`); '' for an id
 * it has none for, so a stray id never becomes markup. The globe of Automatic carries a class of its
 * own: it is drawn in the text colour and needs no hairline round its box.
 */
function flagSvg(id: Payload): string {
  const svg = word(FLAGS, String(id));
  return id === 'auto' ? svg.replace('<svg class="flag"', '<svg class="flag flag-auto"') : svg;
}

/**
 * 1.9 A3.2: the picker — a menu button (WAI-ARIA APG *Menu Button*) showing the shown language's flag,
 * with a caret; its name says what it is ("Language: English", `buttonLabel`), its tooltip what follows
 * it and what does not (`note`, §3 A4). The flag is decoration (`aria-hidden`): English is *English*,
 * not "United States". While `langOpen`, the list under it.
 */
function sLanguage(): string {
  const l = languageModel();
  if (!l) return '';
  return '<div class="lng"><button class="lng-btn" data-act="langOpen" aria-haspopup="menu" aria-expanded="' + langOpen
    + '" aria-controls="lng-menu" aria-label="' + esc(l.buttonLabel) + '" title="' + esc(l.note) + '">'
    + flagSvg(l.flag) + '<span class="lng-caret" aria-hidden="true">▾</span></button>'
    + (langOpen ? languagePop(l) : '') + '</div>';
}

/**
 * 1.9 A3.3: the open list — a menu of radio items, *Automatic* first, then every available language:
 * its flag, its own name in its own `lang` (a screen reader reads it in the right voice, a browser picks
 * the right Han glyphs for ja, zh-CN and zh-TW), and where it differs its name in the reader's language,
 * dim, a comma between the two for a screen reader alone — text of the line at no size (`.lng-sep`, the
 * technique of the ⚠'s words, 1.7 D-A): a visually hidden box of its own (`.sr`) is read by Chrome as a
 * block apart, "Deutsch , German". The checked one carries a ✓ (text, not colour). Under the list the
 * note and the quality line (§3 A4, §7a Q8), always.
 */
function languagePop(l: Payload): string {
  const items = (l.options as Payload[]).filter((o) => !!o && typeof o === 'object').map((o) => {
    const checked = o.checked === true;
    // 1.13 A2 rule 5 (§0a.1): the own name in its own direction as well — Deutsch left to right inside an Arabic list,
    // العربية right to left inside an English one —, exactly 'ltr' or 'rtl' (textDir); Automatic, in the reader's
    // language, takes the page's.
    const own = '<span' + (typeof o.lang === 'string' && o.lang ? ' lang="' + esc(o.lang) + '"' : '')
      + (textDir(o.dir) ? ' dir="' + textDir(o.dir) + '"' : '') + '>' + esc(o.native) + '</span>';
    const theirs = typeof o.name === 'string' && o.name ? '<span class="lng-sep">,</span> <span class="meta">' + esc(o.name) + '</span>' : '';
    return '<li role="menuitemradio" aria-checked="' + checked + '" tabindex="-1" data-act="lang" data-id="' + esc(o.id) + '">'
      + flagSvg(o.flag) + '<span class="lng-text">' + own + theirs + '</span>'
      + (checked ? '<span class="lng-check" aria-hidden="true">✓</span>' : '') + '</li>';
  }).join('');
  return '<div class="lng-pop"><ul id="lng-menu" role="menu" aria-label="' + esc(l.menuLabel) + '">' + items + '</ul>'
    + '<p class="meta lng-note">' + esc(l.note) + '</p><p class="meta lng-note">' + esc(l.quality) + '</p></div>';
}

/** The picker on the page, or null. */
function pickerBox(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-sec="provider"] .lng');
}

/** The list's items, in their order; none while it is closed. */
function languageItems(box: Payload): HTMLElement[] {
  return box && typeof box.querySelectorAll === 'function' ? Array.from(box.querySelectorAll('[role="menuitemradio"]')) : [];
}

/**
 * 1.11 A1 rule 3: the names type-ahead matches, per item of the open list — the option's own name and its name in
 * the reader's language, as the view model gives them (the item's `data-id` finds its option).
 */
function languageNames(items: HTMLElement[]): string[][] {
  const l = languageModel();
  const options = l ? (l.options as Payload[]).filter((o) => !!o && typeof o === 'object') : [];
  return items.map((el) => {
    const id = el && el.dataset ? el.dataset.id : undefined;
    const o = options.find((x) => x.id === id);
    return o ? [o.native, o.name].filter((x: Payload) => typeof x === 'string' && x !== '') : [];
  });
}

/**
 * Opens or closes the list in place: the button stays the element it is — so the focus on it survives —,
 * its `aria-expanded` follows, and the list is added or taken out. `focus`: 'checked' puts the focus on the
 * checked item (the first when none is), 'button' on the button — before the list goes, so a Tab pressed
 * in the list moves on from the button —, null nowhere.
 */
function setLanguageOpen(open: boolean, focus: 'checked' | 'button' | null): void {
  const l = languageModel();
  langOpen = open && l !== null;
  const box = pickerBox();
  if (!box) return;
  const btn = box.querySelector<HTMLElement>('.lng-btn');
  if (btn) btn.setAttribute('aria-expanded', String(langOpen));
  if (focus === 'button' && btn) btn.focus();
  const pop = box.querySelector('.lng-pop');
  if (pop && pop.parentNode) pop.parentNode.removeChild(pop);
  if (langOpen && l) {
    box.insertAdjacentHTML('beforeend', languagePop(l));
    glueLabels(box.querySelector('.lng-pop'));
    isolateFigures(box.querySelector('.lng-pop'));
  }
  if (focus === 'checked') {
    const items = languageItems(box);
    const at = items.find((x) => x.getAttribute('aria-checked') === 'true') || items[0];
    if (at) at.focus();
  }
}

/**
 * 1.9 A6: what a key does on item `i` of the `n` items of the open list (the APG menu pattern, radio
 * items): the item the focus moves to — ↓ / ↑ the next / the previous, wrapping round, Home / End the first
 * / the last —; `choose` for Enter and Space; `close` 'button' for Escape (the focus back on the button),
 * 'tab' for Tab (no choice; the focus moves on as Tab does). Moving chooses nothing. Null: not the list's key.
 * 1.11 A1 rule 3: with the items' `names` (per item its own name and its name in the reader's language), a
 * printable key moves the focus by type-ahead (langTypeAhead) — and chooses nothing either.
 */
function langKeyMove(n: number, i: number, key: string, names?: ReadonlyArray<ReadonlyArray<string>>):
  { focus?: number; choose?: true; close?: 'button' | 'tab' } | null {
  if (key === 'Escape') return { close: 'button' };
  if (key === 'Tab') return { close: 'tab' };
  if (n <= 0) return null;
  const at = i >= 0 && i < n ? i : 0;
  switch (key) {
    case 'ArrowDown': return { focus: (at + 1) % n };
    case 'ArrowUp': return { focus: (at - 1 + n) % n };
    case 'Home': return { focus: 0 };
    case 'End': return { focus: n - 1 };
    case 'Enter':
    case ' ':
      return { choose: true };
    default: {
      const to = names ? langTypeAhead(names.slice(0, n), at, key) : null;
      return to === null ? null : { focus: to };
    }
  }
}

/**
 * 1.11 A1 rule 3 (§7a Q13): type-ahead in the open list, the APG menu pattern's — a printable key (one grapheme:
 * a key name such as "Shift" or "Dead" is none; the keydown handler has already let Ctrl, Alt and ⌘ pass) moves the
 * focus to the next item after `at` whose own name or name in the reader's language starts with it,
 * case-insensitive in the page's language, wrapping round to the item itself last. The index, or null: no such
 * item, or no printable key. "h" on an English page from English reaches हिन्दी (Hindi), then Magyar (Hungarian).
 */
function langTypeAhead(names: ReadonlyArray<ReadonlyArray<string>>, at: number, key: string): number | null {
  if (typeof key !== 'string' || key.trim() === '' || graphemes(key) !== 1) return null;
  const low = (x: string): string => {
    try { return x.toLocaleLowerCase(LOCALE); } catch { return x.toLowerCase(); }
  };
  const k = low(key);
  const n = names.length;
  for (let step = 1; step <= n; step++) {
    const j = (at + step) % n;
    const item = names[j] || [];
    if (item.some((x) => typeof x === 'string' && x !== '' && low(x).startsWith(k))) return j;
  }
  return null;
}

/** How many graphemes a key's text is — what a reader sees as one character (U+0915 U+094D… is one, "Tab" three). */
function graphemes(s: string): number {
  const Seg = (Intl as Payload).Segmenter;
  if (typeof Seg === 'function') {
    let count = 0;
    for (const _ of new Seg(undefined, { granularity: 'grapheme' }).segment(s)) { void _; count++; }
    return count;
  }
  return Array.from(s).length;
}

/**
 * 1.9 A3.4: a choice. The checked item only closes the list; any other posts its id once — the host writes
 * the setting, and the whole push that answers brings the page's words (applyWords) —, closes the list and
 * asks that render to put the focus back on the button, where it is meanwhile.
 */
function chooseLanguage(el: HTMLElement): void {
  const l = languageModel();
  const id = el.dataset ? el.dataset.id : undefined;
  const opt = l ? (l.options as Payload[]).find((o) => !!o && typeof o.id === 'string' && o.id === id) : null;
  setLanguageOpen(false, 'button');
  if (!opt || opt.checked === true) return;
  focusLanguageAfterRender = true;
  post({ type: 'setLanguage', id: opt.id });
}

/** A tag the page's `lang` and its formats may take — the host's `setLang` rule. */
const WORDS_TAG = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;
/** A Unicode extension of a tag (`-u-nu-thai`, `-u-hc-h12`): the singleton `u` and its keys and types. */
const UNICODE_EXTENSION = /-u(?:-[A-Za-z0-9]{2,8})+$/;

/**
 * 1.9 P19 (§7c decision a): whether `tag` is a language tag the page may take — the tag rule with a Unicode extension
 * allowed at its end, because the host's `locale()` is a canonical locale and keeps one (`de-DE-u-nu-thai` under
 * `auto` for a VS Code that reports it): stripped before the rule, and the whole tag must be one Intl canonicalises.
 */
function wordsTag(tag: unknown): boolean {
  if (typeof tag !== 'string' || tag.length > 64 || !WORDS_TAG.test(tag.replace(UNICODE_EXTENSION, ''))) return false;
  try {
    return Intl.getCanonicalLocales(tag).length === 1;
  } catch {
    return false;
  }
}

/**
 * 1.9 A3.4: the words of a whole push after a language switch — checked before anything of them is used:
 * `lang` and `locale` a language tag each (wordsTag), `dict` a plain object whose string values replace the whole
 * dictionary (other values dropped). Anything else and the page keeps the words it has (false). The host
 * escaped every value already, as it does for the dictionary written into a new page. 1.13 A2 rule 1 (§0a.1): `dir`
 * turns the page — its root's `dir` and DIR — before the render the push carries, and only when it is exactly 'ltr'
 * or 'rtl' (textDir): any other value leaves the direction as it was, the words taken all the same.
 */
function applyWords(w: unknown): boolean {
  if (!w || typeof w !== 'object' || Array.isArray(w)) return false;
  const x = w as Payload;
  if (!wordsTag(x.lang) || !wordsTag(x.locale)) return false;
  const dict = x.dict;
  if (!dict || typeof dict !== 'object' || Array.isArray(dict)) return false;
  const next: Record<string, string> = {};
  for (const k of Object.keys(dict)) if (typeof dict[k] === 'string') next[k] = dict[k];
  for (const k of Object.keys(L10N)) delete L10N[k];
  for (const k of Object.keys(next)) L10N[k] = next[k];
  if (document.documentElement) document.documentElement.lang = x.lang;
  LOCALE = x.locale;
  const d = textDir(x.dir);
  if (d) {
    if (document.documentElement) document.documentElement.dir = d;
    DIR = d;
  }
  return true;
}

/**
 * The filter bar: a labelled grid of two rows — range, models — with the labels in a column of
 * their own, so the chips line up under each other instead of running on as one paragraph of
 * buttons. Everything it decides is view state; nothing here is a setting. 1.7 F1: the providers'
 * row is gone — the provider switch at the top of the page (sProvider) stands above every section,
 * the filtered ones included.
 */
function controls(): string {
  const r = vm.range;
  // A selected preset is never folded away, the way a filtered-on model is not: a chip the
  // reader cannot see is a range they cannot leave.
  const presets = r.presets.filter((p: Payload) => allRanges || RANGE_CHIPS.indexOf(p) >= 0 || r.preset === p);
  const restRanges = r.presets.length - presets.length;
  const chips = presets.map((p: Payload) => '<button data-act="range" data-preset="' + esc(p) + '" aria-pressed="'
    + (r.preset === p) + '">' + presetLabel(p) + '</button>').join('');
  // The table splits main and sub-agent rows per model; the filter does not, so the same
  // name would otherwise appear twice as two chips that toggle the same thing. 2.1.1 audit A5-1: the view model hands the
  // bar those names (`modelChips`, the Models table's first twelve, each once) — not the table, whose figures move with
  // every reply of a running session and rewrote the bar, the custom date fields with it, each time.
  const names: string[] = [];
  for (const n of vm.modelChips || []) {
    if (typeof n === 'string' && names.indexOf(n) < 0) names.push(n);
    if (names.length >= 12) break;
  }
  // The table is filtered by the very chips this row draws, so a model filtered down to
  // nothing in this range has no row to take its name from. Its chip is added anyway: a
  // filter with no chip is a filter the reader cannot see and cannot switch off, and the
  // sections would go on saying "no data in this range" about a range that has plenty.
  for (const n of vm.ui.models) if (names.indexOf(n) < 0) names.push(n);
  // Beyond four the row is one chip until it is asked for — a dozen model names is the widest
  // thing on the bar. A filtered-on model stays visible whatever the fold says.
  const many = names.length > MODEL_CHIPS;
  const openRow = !many || allModels;
  const shown = names.filter(n => openRow || vm.ui.models.indexOf(n) >= 0);
  const models = (openRow ? '' : '<button data-act="moreModels">'
      + tr('models ({0}) ▾', names.length) + '</button>')
    + shown.map(name => '<button data-act="model" data-model="'
      + esc(name) + '" aria-pressed="' + (vm.ui.models.indexOf(name) >= 0) + '">'
      + esc(name) + '</button>').join('')
    + (vm.ui.models.length ? '<button data-act="clearModels">' + tr('clear') + '</button>' : '')
    + (openRow && many ? '<button data-act="moreModels">' + tr('fewer ▴') + '</button>' : '');
  // The two date fields are the rarest control on the page and the widest; they stay folded
  // until the range is one they belong to, or until the reader asks for them.
  const custom = r.preset === 'custom' || r.preset === 'all' || showDates;
  const dates = custom
    ? '<div class="wrap full"><label class="meta" for="tp-from">' + tr('from') + '</label>'
      + '<input id="tp-from" type="date" data-role="from" value="' + esc(r.from) + '">'
      + '<label class="meta" for="tp-to">' + tr('to') + '</label>'
      + '<input id="tp-to" type="date" data-role="to" value="' + esc(r.to) + '">'
      + '<button data-act="customRange">' + tr('apply') + '</button></div>'
    : '';
  return '<div class="bar">'
    + '<span class="meta">' + tr('Range') + '</span>'
    + '<div class="wrap">' + chips
    + '<button data-act="customDates" aria-pressed="' + custom + '">' + tr('custom…') + '</button>'
    + (restRanges > 0 ? '<button data-act="moreRanges">' + tr('more ▾') + '</button>' : '')
    + (allRanges && r.presets.length > RANGE_CHIPS.length
       ? '<button data-act="moreRanges">' + tr('fewer ▴') + '</button>' : '')
    // The range in words ends the row it belongs to rather than taking a line of its own.
    + '<span class="meta cap">' + esc(r.label) + ' · ' + days(esc(r.from)) + rangeArrow() + days(esc(r.to))
    + '</span></div>'
    + '<button class="icon" data-act="refresh" aria-label="' + tr('Refresh') + '"'
    + ' title="' + tr('Rebuild from the transcripts and fetch the quota') + '">' + ICON_REFRESH + '</button>'
    + dates
    + (names.length ? '<span class="meta">' + tr('Models') + '</span><div class="wrap span2">' + models
       + '</div>' : '')
    + projectRow()
    + '</div>';
}

/**
 * 1.14 A5 rule 1 (§0a.8): the filter bar's third row — the view model's project chips (`vm.projectFilter`: the range's
 * projects under the provider switch and the model chips, by usage, then every pressed key without usage), drawn while
 * attribution is on and there is a chip at all. The Models row's markup, class for class: its label in the grid's first
 * column, the chips in a `.wrap.span2`, the fold beyond PROJECT_CHIPS behind "projects (N) ▾" first, "clear" while a
 * chip is pressed, "fewer ▴" last while the fold is open; a pressed chip is never folded away — a chip the reader cannot
 * see is a filter they cannot leave. A chip carries the project's key (`data-project`, what the host takes back — never
 * a name) and the label the view model built for it.
 */
function projectRow(): string {
  const chips: Payload[] = projectChips();
  if (!chips.length) return '';
  const pressed = chips.filter(c => c.pressed === true);
  const many = chips.length > PROJECT_CHIPS;
  const open = !many || allProjects;
  const shown = chips.filter(c => open || c.pressed === true);
  return '<span class="meta">' + tr('Projects') + '</span><div class="wrap span2">'
    + (open ? '' : '<button data-act="moreProjects">' + tr('projects ({0}) ▾', chips.length) + '</button>')
    + shown.map(c => '<button data-act="project" data-project="' + esc(c.key) + '" aria-pressed="'
      + (c.pressed === true) + '">' + projectName(c.key, c.label) + '</button>').join('')
    + (pressed.length ? '<button data-act="clearProjects">' + tr('clear') + '</button>' : '')
    + (open && many ? '<button data-act="moreProjects">' + tr('fewer ▴') + '</button>' : '')
    + '</div>';
}

/** 1.14 A5 rule 1: the chips the view model hands the bar — each with a string key and label — or none (attribution off). */
function projectChips(): Payload[] {
  const f = vm && vm.projectFilter;
  if (!f || !Array.isArray(f.chips)) return [];
  return f.chips.filter((c: Payload) => c && typeof c.key === 'string' && typeof c.label === 'string');
}

/**
 * 1.14 A5 rule 1 (§0a.8): the project filter the page sends back with every filter message — the keys of the chips drawn
 * pressed. Not `vm.ui.projects`: the stored list may hold a key the label table no longer has (a project folded or
 * pruned), which the view model ignores and draws no chip for; sending it back would keep a filter nobody can see.
 */
function pressedProjects(): string[] {
  return projectChips().filter(c => c.pressed === true).map(c => c.key);
}

/**
 * 1.14 A5 rule 5: a project's label as the page draws it. A folder's name and a pseudonym (`p:8f31c0a4e2b1`) are data —
 * one left-to-right unit in a right-to-left page, whatever connector they start or end with (`_-app`, `@scope`): a
 * `<span class="pname">`, which isolateFigures makes that unit (by the DOM API, as every unit). `(no project)` and
 * `other projects` — the keys '' and '*' — are words of the page's language, drawn as they are.
 */
function projectName(key: string, label: string): string {
  return key === '' || key === '*' ? esc(label) : '<span class="pname">' + esc(label) + '</span>';
}

/**
 * 1.14 Review 2 F3: a cell's text that may name a project — through projectName when the row carries the key of the project
 * it names (a SessionRow's projectKey, a top project's projectKey, a top session's detailProjectKey), else escaped as it is
 * (a model's entry, a session id).
 */
function projectLabelOf(key: unknown, label: unknown): string {
  return typeof key === 'string' ? projectName(key, String(label)) : esc(label);
}

// -- sections ---------------------------------------------------------------

function sSummary(): string {
  if (!vm.digest.length) return '<p class="empty">' + tr('Not enough data for a summary yet.') + '</p>';
  // 1.10 B5 rule 3: the view model's sentences, each number kept with its unit.
  return '<ul>' + vm.digest.map((s: Payload) => '<li>' + glue(days(esc(s))) + '</li>').join('') + '</ul>';
}

function quotaCard(q: Payload): string {
  let h = '<div class="card"><div class="row"><span class="name">' + esc(q.title) + '</span>'
    + '<span class="meta' + (q.stale ? ' warn' : '') + '">'
    // planText already carries the word "plan" and, for a name out of the settings, the
    // "(as configured)" that keeps it apart from something a provider said.
    + glue([q.planText ? esc(q.planText) : '', q.origin ? esc(q.origin) : '',
       q.ageText ? ageSpan(q.ageText) : ''].filter(Boolean).join(' · '))
    + (q.stale ? ' ⚠ ' + tr('stale') : '') + '</span></div>';
  // 1.7 W1: our own last fetch failed after the reading below — said directly under the header, in
  // the dim tone and without a glyph: a fact about our fetch, not an alarm about the quota.
  if (typeof q.lastFailure === 'string' && q.lastFailure) h += '<div class="meta lastfail">' + glue(esc(q.lastFailure)) + '</div>';
  // 1.15 §3 A5 rules 2 and 6 (R-QUOTA-114-auto-mirror): under `auto`/`cache` beside a stale reading, the view model's sentence
  // that Token Pace fetched nothing itself — a `meta` line in the card's reading order, after the header —, and under `auto`
  // its button, the problemAction's pattern (`cmd`: the host runs *Fetch Quota Now*, which asks). A payload without the
  // fields — an older build — draws nothing.
  if (typeof q.sourceNote === 'string' && q.sourceNote) {
    const act = q.sourceAction && typeof q.sourceAction.command === 'string' && typeof q.sourceAction.label === 'string'
      ? q.sourceAction : null;
    h += '<div class="meta srcnote">' + esc(q.sourceNote)
      + (act ? ' <button data-act="cmd" data-id="' + esc(act.command) + '">' + esc(act.label) + '</button>' : '')
      + '</div>';
  }
  // 2.0 §3 B6: a provider without a quota — the view model's one sentence that says so, a `meta` line in the card's
  // reading order after the header; such a card has no window, problem or sparkline to draw. A payload without the field
  // (an older build) draws nothing.
  if (typeof q.noQuota === 'string' && q.noQuota) h += '<div class="meta noquota">' + esc(q.noQuota) + '</div>';
  if (q.problem) {
    // 2.1.3 R3-5: no status region — the quota section is drawn anew at every quota push (every few seconds while the
    // page is visible), and a live region inserted with its words may be announced again each time. A card's static text.
    h += '<div class="box">' + esc(q.problem)
      + (q.problemKind ? ' <span class="meta">(' + esc(q.problemKind) + ')</span>' : '')
      + (q.problemAction ? '<br><button data-act="cmd" data-id="' + esc(q.problemAction.command)
         + '">' + esc(q.problemAction.label) + '</button>' : '')
      + '</div>';
  }
  for (const w of q.windows) {
    const f = w.forecast;
    const end = f && f.endPercent !== null && f.endPercent !== undefined ? f.endPercent : null;
    const reset = orElse(w.resetLine, fbResetLine(w));
    const state = orElse(w.stateText, fbStateText(w));
    // A window still measuring has no pace to report; the sentence that said so at length
    // ("measuring · window just reset") is not printed anywhere.
    const said = w.verdict && !w.verdict.measuring && typeof w.verdict.text === 'string'
      ? w.verdict.text : '';
    // A window whose stated reset has passed is not being judged: the reading belongs to the
    // window before it, which is why the bar below is neutral and its explanation is titled
    // "Why grey". The verdict beside them is that same reading, so it wears neither the pace
    // colour nor the warning arrow — a red "▲ exhausted" over a grey bar is the card
    // contradicting its own explanation.
    const judged = w.display !== 'resetDue';
    // A limit the provider reports as reached is red wherever it is shown: the bar below wears
    // 'error' for it, and so does the chip — the pace level alone would leave it dim whenever
    // the pace happened to be fine.
    const chipLevel = w.display === 'limitReached' ? 'error' : w.level;
    const verdict = [said ? (judged && chipLevel !== 'ok' ? '▲ ' : '') + esc(said) : '', esc(state)]
      .filter(Boolean).join(' · ');
    // Why the bar wears its colour, on hover and on focus: the block is focusable and points
    // at its own explanation, the same way a key figure does. A payload without the field —
    // an older build — gets neither the attributes nor an empty panel.
    const ex = w.explain && Array.isArray(w.explain.lines) ? w.explain : null;
    const popId = ex ? 'pop-q-' + String(q.source) + '-' + String(w.id).replace(/[^A-Za-z0-9_-]/g, '-') : '';
    // The verdict goes into the header row, between the label and the figure, so the card
    // spends no line of its own on it; the elapsed marker and the darker fill beyond it say
    // the same thing in the bar underneath.
    // 1.10 B5 rule 1 (row 13): the verdict and the figure are one box (`.vf`) that wraps as a whole — a narrow
    // sidebar puts both on the next line, never the figure alone. Without a verdict the row does not wrap at all
    // (`solo`): the label wraps inside itself and the figure keeps to its last line.
    h += '<div class="win"' + (ex ? ' tabindex="0" data-explain aria-describedby="' + esc(popId) + '"' : '')
      + '><div class="win-top' + (verdict ? '' : ' solo') + '"><span>' + esc(w.label)
      + (reset ? ' · ' + esc(reset) : '') + '</span>'
      + '<span class="vf">'
      + (verdict ? '<span class="verdict' + (judged ? ' ' + esc(chipLevel) : '') + '">'
         + glue(verdict) + '</span>' : '')
      + '<b>' + esc(w.percentText) + '</b></span></div>'
      // A limit the provider itself reports as reached is red wherever it is drawn — the
      // status bar paints the alarm for it whatever the percentage says — so the bar here
      // says the same rather than letting the pace decide a colour it did not decide.
      + bar(w.percent, !judged ? 'neutral' : w.display === 'limitReached' ? 'error' : w.level,
            w.elapsed, end, w.aria, judged && w.display !== 'unlimited');
    // A forecast that only repeats a word the card has already printed — in the verdict, in
    // the state beside it or in the reset line — is not a second fact. A "full" forecast on a
    // window that has just reset is dropped for a second reason: the reading it is built on
    // belongs to the window before the reset, which is why the bar is neutral, not red. A
    // forecast still measuring has nothing to say about the window yet and is not a line.
    const trusted = !(w.display === 'resetDue' && f && f.state === 'full')
      && !(f && f.state === 'measuring');
    // Word for word against each line already on the card, never as a substring: a forecast
    // that merely contains a word said above it is still a sentence of its own.
    const printed = [said.toLowerCase(), state.toLowerCase(), reset.toLowerCase()];
    if (f && f.text && trusted && printed.indexOf(f.text.toLowerCase()) < 0) {
      h += '<div class="meta">' + glue(esc(f.text)) + '</div>';
    }
    // 1.6 N7: how much of what this machine counted over the window came from Claude Code's
    // subagents — the view model's words, a share of tokens and never of the quota, dim like every
    // line of the card that is not the provider's reading. Absent (Codex, no bounds, nothing
    // counted, an older build) is no line at all.
    if (typeof w.agentShare === 'string' && w.agentShare) {
      h += '<div class="meta agshare">' + shareLine(w.agentShare, w.agentShareParts) + '</div>';
    }
    if (hasSpark(w.spark)) h += sparkSvg(w.spark, { src: q.source, win: w.id });
    if (ex) h += explainPop(ex, popId);
    h += '</div>';
  }
  // The sparklines' span, said once per card rather than under each of them. Only the slotted
  // spark covers seven days; a payload from a build that still sends the 24-hour list gets no
  // caption that would misstate it.
  if (q.windows.some((w: Payload) => w.spark && !Array.isArray(w.spark) && hasSpark(w.spark))) {
    h += '<div class="meta">' + tr('sparkline: last 7 days') + '</div>';
  }
  if (q.extra) {
    h += '<div class="win"><div class="win-top"><span>'
      + (q.extra.billed ? tr('Extra usage (billed)') : tr('Extra usage'))
      + '</span><b>' + esc(q.extra.text) + '</b></div>'
      + (q.extra.utilization === null ? ''
         : bar(q.extra.utilization, 'extra', null, null,
               { now: Math.round(q.extra.utilization), max: 100, text: q.extra.text }))
      + '</div>';
  }
  // Only ever present when the provider reported no window at all. It is a count, not a
  // window: no bar, no percentage, no pace — the sentence itself says what it is not.
  // 2.1.3 R3-5: a card's static text, no status region (see the problem box above).
  if (q.localBlock) h += '<div class="box info">' + esc(q.localBlock.text) + '</div>';
  // 2.0 §3 B4 rule 5: the provider's own deletion of its transcripts, the view model's sentence, dim.
  if (typeof q.retention === 'string' && q.retention) h += '<div class="meta retention">' + glue(esc(q.retention)) + '</div>';
  // 1.8 A5: the Claude card's prompt-cache block — per session whose one-hour cache cools or went
  // cold, at most three, the most urgent first: its state line, then what a cold start would cost;
  // then how many more there are. Every word is the view model's (the `~` of an estimate and "estimated
  // from the transcript" included), in the dim tone of the card's other lines, and no live region: the
  // section is rewritten every few seconds while a line counts down. Nothing while none cools — a warm
  // cache is not news. No button: the keep-warm prompt is not built (1.8 §7a Q1). 1.8 B2: a keep-warm
  // note under the entry it concerns (a countdown under way, no terminal of this window runs the
  // session, the last line got no answer) and today's keep-warm accounting under the block — the same
  // dim tone, the view model's words; the countdown is cancelled in the status bar, not here. The page
  // reads `lines` and `moreText` and never `all`, which the host keeps for the markdown document.
  const cw = q.cacheWatch && Array.isArray(q.cacheWatch.lines) ? q.cacheWatch : null;
  if (cw) {
    const kw = cw.keepWarm && typeof cw.keepWarm === 'object' ? cw.keepWarm : null;
    const notes = kw && Array.isArray(kw.notes) ? kw.notes : [];
    cw.lines.forEach(function (l: Payload, i: number) {
      if (!l || typeof l.text !== 'string' || !l.text) return;
      h += '<div class="meta pc-line">' + glue(esc(l.text)) + '</div>';
      if (typeof l.cost === 'string' && l.cost) h += '<div class="meta pc-cost">' + glue(esc(l.cost)) + '</div>';
      for (const n of notes) {
        if (n && n.line === i && typeof n.text === 'string' && n.text) h += '<div class="meta pc-note">' + glue(esc(n.text)) + '</div>';
      }
    });
    if (typeof cw.moreText === 'string' && cw.moreText) h += '<div class="meta pc-more">' + glue(esc(cw.moreText)) + '</div>';
    if (kw && typeof kw.today === 'string' && kw.today) h += '<div class="meta pc-today">' + glue(esc(kw.today)) + '</div>';
  }
  // 1.8 A6: the Codex card's one line — until when OpenAI keeps the prompt prefix at least — last on
  // that card, the view model's words.
  if (typeof q.codexCache === 'string' && q.codexCache) h += '<div class="meta pc-codex">' + glue(days(esc(q.codexCache))) + '</div>';
  // The bridge's prompt-cache line, last, and only when the status line delivered one: the
  // words are the view model's, dashes included, and the countdown in them is as of the
  // model's own clock — nothing here ticks on its own.
  if (q.promptCache && q.promptCache.text) {
    // Its own age, like the context card's: the header above belongs to the source that won
    // the quota race, which is not the mirror this line was read from. A payload without the
    // fields — an older build — is marked neither fresh nor stale.
    const aged = q.promptCache.fresh === false;
    const seen = [q.promptCache.ageText ? tr('updated {0}', ageSpan(q.promptCache.ageText)) : '',
      aged ? '⚠ ' + tr('stale') : ''].filter(Boolean).join(' · ');
    h += '<div class="meta' + (aged ? ' warn' : '') + '" title="'
      + esc(q.promptCache.note) + '">' + glue(esc(q.promptCache.text)
      + (seen ? ' · ' + seen : '')) + '</div>';
  }
  // The full freshness row and the official page stay in the markdown view, where there is
  // room for them, and the tooltip links the official page from the provider name.
  return h + '</div>';
}

/**
 * Why a window wears its colour: the title names the colour, the lines say what the bar was
 * judged from. Every word is the view model's — the same lines the markdown prints under its
 * table and the Quick Pick carries as the item detail. Written hidden and left in the markup,
 * like the KPI panel, so the block has something to point at with aria-describedby.
 */
function explainPop(e: Payload, id: string): string {
  return '<div class="pop" role="tooltip" id="' + esc(id) + '" hidden>'
    + '<div><b>' + esc(e.title) + '</b></div>'
    + e.lines.map((l: Payload) => '<div>' + esc(l) + '</div>').join('')
    + '</div>';
}

/**
 * The problem kinds the two exits below actually repair. A card that failed for any other
 * reason — offline, a rejected token, a retry pending — keeps its own problem box: offering
 * "fetch it now" to a window that is already fetching, or the status line to a token the
 * provider refused, would name an exit that leads nowhere.
 */
var INVITE_KINDS = ['consentPending', 'modeCache', 'quotaOff', 'noFile', 'unknown'];

/**
 * No reading at all. The manager always builds one card per provider, so "no cards" is not
 * the state a user is in: what they see is a card per provider with nothing in it. Both are
 * the same situation and both end here — every card carries no window, no extra usage and a
 * problem one of the two exits repairs.
 */
function noReadingYet(): boolean {
  if (!vm.quotas.length) return true;
  // 2.0 §3 B6: a provider without a quota is never waiting for a reading — its card is drawn whatever the others say
  // (sQuota puts it after the invitation), and the switch's view of such a provider alone draws its card, not the
  // invitation; under All without a card of a provider with a quota, the invitation stands as before.
  const waiting = vm.quotas.filter(function (q: Payload) { return !q.noQuota; });
  if (!waiting.length) return !vm.provider || vm.provider === 'all';
  return waiting.every(function (q: Payload) {
    return (!q.windows || !q.windows.length) && !q.extra && !!q.problem
      && INVITE_KINDS.indexOf(q.problemKind || 'unknown') >= 0;
  });
}

/**
 * A state with two exits, and naming them is the whole point: nothing here invents a
 * percentage, it says how one could be read. What each provider is waiting for is kept as a
 * line below, so the reason is not lost with the cards it replaces.
 *
 * 2.1 §3 B2: the second exit — the Claude Code status line — only while a waiting card's provider can
 * be read from it (`statusLine`, the registry's capability on the card; the Claude Code view, and All
 * while Claude Code's card waits). Under a view without one (Codex) the invitation offers the fetch
 * alone, in a sentence of its own: a provider without a status line never names one.
 */
function quotaInvitation(): string {
  const why = vm.quotas.map(function (q: Payload) {
    return q.problem ? esc(q.title) + ': ' + esc(q.problem) : '';
  }).filter(Boolean).join(' · ');
  const statusLine = vm.quotas.some(function (q: Payload) { return !q.noQuota && q.statusLine === true; });
  // One key per form, not lines added together: a translator needs the whole sentence. 2.1.3 R3-5: no status region —
  // the quota section, and this box with it, is drawn anew at every quota push.
  return '<div class="box info">'
    + (statusLine
      ? tr('No quota reading yet. There are two ways to get one: fetch it from the provider, which asks for network access first, or connect the Claude Code status line, which mirrors the figures Claude Code already has on this machine.')
      : tr('No quota reading yet. You can fetch it from the provider, which asks for network access first.'))
    + '<br><button data-act="cmd" data-id="tokenPace.refreshQuota">' + tr('Fetch quota now') + '</button>'
    + (statusLine
      ? ' <button data-act="cmd" data-id="tokenPace.connectStatusLine">' + tr('Connect the status line') + '</button>'
      : '')
    + (why ? '<div class="meta">' + why + '</div>' : '')
    + '</div>';
}

/**
 * 1.6 N7: a window's subagent share line, escaped, with its percent kept whole — "58 %" is a figure
 * and its unit, and a 260 px sidebar broke the line between the two. The words are the view model's;
 * the one figure with a space in it, the share, is found where the line ends it and wrapped. The
 * token figures ("≈176.5K") have no break opportunity of their own.
 */
function shareLine(text: string, parts: Payload): string {
  const s = esc(text);
  const p = parts && typeof parts.share === 'string' && parts.share ? esc(parts.share) : '';
  const at = p ? s.lastIndexOf(p) : -1;
  return at < 0 ? s : s.slice(0, at) + '<span class="nobr">' + p + '</span>' + s.slice(at + p.length);
}

function sQuota(): string {
  // 2.0 §3 B6: the invitation stands for the providers with a quota; the cards of those without one follow it.
  if (noReadingYet()) {
    return quotaInvitation() + vm.quotas.filter(function (q: Payload) { return !!q.noQuota; }).map(quotaCard).join('');
  }
  // 2.0 §3 B6: the legend explains the bars — a view of cards without a quota (the Gemini CLI view) draws none.
  if (vm.quotas.every(function (q: Payload) { return !!q.noQuota; })) return vm.quotas.map(quotaCard).join('');
  return vm.quotas.map(quotaCard).join('')
    + '<div class="legend"><span><i class="dot time"></i>' + tr('time elapsed') + '</span>'
    + '<span><i class="dot fc"></i>' + tr('projected at the reset') + '</span></div>';
}

/**
 * One Claude Code session's context window.
 *
 * Deliberately not a quota card: no verdict, no pace, no forecast, and a dim bar rather than a
 * coloured one — a full context window is a fact about a conversation, not a warning about an
 * account. Without a window size there is no bar and no percentage at all, only the tokens.
 */
function sContext(): string {
  const c = vm.context;
  if (!c) {
    return '<p class="empty">' + tr('No context reading. The Claude Code status line is what reports it.')
      + '<br><button data-act="cmd" data-id="tokenPace.connectStatusLine">'
      + tr('Connect the status line') + '</button></p>';
  }
  const age = [c.ageText ? tr('updated {0}', ageSpan(c.ageText)) : '', c.fresh ? '' : '⚠ ' + tr('stale')]
    .filter(Boolean).join(' · ');
  let h = '<div class="card"><div class="row"><span class="name">' + tr('Context window') + '</span>'
    + '<span class="meta' + (c.fresh ? '' : ' warn') + '">' + age + '</span></div>'
    + '<div class="win"><div class="win-top"><span>' + esc(c.note) + '</span><b>'
    + esc(c.text) + '</b></div>';
  // A bar needs a denominator. With none, the tokens stand alone — a full-width bar would
  // claim the conversation is full, an empty one that it is empty.
  if (c.size !== null && c.percentText !== '–') {
    h += bar(pctOf(c), 'neutral', null, null,
      { now: Math.round(pctOf(c)), max: 100, text: tr('context window: {0}', c.text) });
  }
  return h + '</div></div>';
}

/** The share the card draws, read back from the text the view model already rounded. */
function pctOf(c: Payload): number {
  const n = parseFloat(String(c.percentText));
  return isFinite(n) ? n : 0;
}

/**
 * The colour of a delta, from the figure's polarity and from nothing else. An arrow with no
 * direction to judge — "new", a rounding dot, a figure that is neither good nor bad up — is
 * dim: a colour there would state a verdict the number does not carry.
 */
function deltaClass(k: Payload): string {
  const p = k.polarity;
  const glyph = k.delta ? k.delta.glyph : '';
  if (p !== 'upGood' && p !== 'upBad') return 'neutral';
  if (glyph === '▲') return p === 'upGood' ? 'good' : 'bad';
  if (glyph === '▼') return p === 'upGood' ? 'bad' : 'good';
  return 'neutral';
}

/**
 * One labelled line of an explanation. An empty text writes nothing at all: a "Compared with"
 * with nothing behind it would announce a comparison that was never made.
 */
function popLine(label: string, text: Payload): string {
  const t = text === null || text === undefined ? '' : String(text);
  // 1.10 B5 rules 2 and 3: an explanation's days kept whole, its numbers with their units.
  return t ? '<div><b>' + esc(label) + '</b> ' + glue(days(esc(t))) + '</div>' : '';
}

/**
 * The card's own explanation, every word of it from the view model. The provider names are
 * the registry's, the same ones every other heading uses.
 *
 * Hidden until it is hovered or focused, and it stays in the markup either way: the card
 * points at it with aria-describedby, and an element that is written only on hover has no id
 * to point at.
 */
function kpiPop(k: Payload, id: string): string {
  const e = k.explain;
  if (!e) return '';
  return '<div class="pop" role="tooltip" id="' + esc(id) + '" hidden>'
    + popLine(tr('What'), e.what)
    + popLine(tr('How'), e.how)
    + popLine(tr('Period'), e.period)
    + (e.compare ? popLine(tr('Compared with'), e.compare.against + ' · ' + e.compare.previous) : '')
    // 2.0 §3 A3 rule 9: one entry per provider of the filter, joined by the language's own list separator.
    + (Array.isArray(e.split) && e.split.length > 0
       ? popLine(tr('Split'), listOf(e.split.map((x: Payload) => srcName(x.source) + ' ' + String(x.text))))
       : '')
    + popLine(tr('Basis'), e.provenance)
    + popLine(tr('Spark'), e.sparkNote)
    + '</div>';
}

function sKpis(): string {
  return '<div class="kpis">' + vm.kpis.map((k: Payload) => {
    const d = k.delta
      ? '<span class="d ' + deltaClass(k)
        + '">' + [k.delta.glyph, k.delta.text].filter(Boolean).map(esc).join(' ') + '</span>'
      : '';
    // Focusable, because an explanation only a mouse can reach is not an explanation. No
    // title attribute beside it: two tooltips over one card is one of them too many.
    const id = 'pop-' + String(k.key);
    return '<div class="kpi" tabindex="0" data-explain aria-describedby="' + esc(id) + '">'
      + '<div class="l">' + esc(k.label) + '</div><div class="v">' + esc(k.value) + '</div>'
      + '<div class="meta">' + d + '</div>' + sparkSvg(normSpark(k.spark))
      + kpiPop(k, id) + '</div>';
  }).join('') + '</div>';
}

/** KPI sparks are absolute values; the shared renderer wants 0..100. */
function normSpark(values: number[]): number[] {
  const max = Math.max.apply(null, values.concat([0]));
  return max > 0 ? values.map(v => (v / max) * 100) : values.map(() => 0);
}

/**
 * Why a row is marked. Worded once, here and in the markdown view, because the two views
 * print the same table and a caveat phrased twice is read as two different caveats.
 */
function approxNote(): string {
  return tr('≈ marks a lower bound: the oldest hours of the span are already rolled up into day totals');
}

/**
 * 1.10 D10 (§3 B5 rule 4): a table cell's column name, and the label the stacked layout prints in front of its
 * value — `{0}:` in the reader's language, whose punctuation is the language's own (a no-break space before the
 * colon in French, a full-width colon in Chinese and Japanese). `data-h` stays the plain name; the narrow width's
 * `td[data-h]::before` prints `data-hl` as it is. The name comes as markup already: a page word (no <, >, " or &
 * in a translation — test/l10n.languages.test.ts) or esc()'d by the caller.
 * 1.11 D1: the label carries its one gap before the value — a space after it, none when it ends in a full-width
 * character (FULL_WIDTH_END: `：` U+FF1A among them), whose glyph holds its own blank. The stylesheet added the space
 * to every label until 1.11, and a full-width colon and that space made a double gap.
 * 1.12 D1 (1.11 Review 1 F3): full-width means the wide forms only — CJK symbols and punctuation (U+3000–U+303F), the
 * full-width forms (U+FF01–U+FF60) and the full-width signs (U+FFE0–U+FFE6). The halfwidth forms (U+FF61–U+FFDC, `｡`
 * `､` and halfwidth Hangul among them) and the halfwidth symbols (U+FFE8–U+FFEE) are narrow and take the space like an
 * ASCII colon. No shipped `{0}:` ends in one; the rule says what 1.11 D1 meant.
 */
const FULL_WIDTH_END = /[\u3000-\u303F\uFF01-\uFF60\uFFE0-\uFFE6]$/;
function dh(name: string): string {
  const label = tr('{0}:', name);
  return ' data-h="' + name + '" data-hl="' + label + (FULL_WIDTH_END.test(label) ? '' : ' ') + '"';
}

/**
 * The words the totals table and the model table share. One heading per column, translated
 * once: the same word heads the column and prefixes the cell in the stacked layout, where
 * `td[data-h]::before` prints this text in the language's `{0}:` (dh() above).
 *
 * 1.11 C3: while custom rates apply (`vm.pricing.custom` — a multiplier other than 1 or a price of the
 * reader's own), the cost column says whose rates its figures are at — "API cost (your rates)" — in every
 * table that heads it with this word, and in its stacked label with it.
 */
function columnWords(): Record<string, string> {
  const custom = !!vm && !!vm.pricing && vm.pricing.custom === true;
  return {
    period: tr('Period'), usage: tr('Usage'), freshInput: tr('Fresh in'),
    cacheWrite5m: tr('Write 5m'), cacheWrite1h: tr('Write 1h'), cacheRead: tr('Cache read'),
    output: tr('Output'), reasoning: tr('Reasoning'), requests: tr('Req.'), cacheHit: tr('Hit'),
    perRequest: tr('Per req.'), cost: custom ? tr('API cost (your rates)') : tr('API cost'), model: tr('Model'), share: tr('Share'),
  };
}

function totalsTable(t: Payload): string {
  const cost = vm.showCost;
  const w = columnWords();
  const head = [w.period, w.usage, w.freshInput, w.cacheWrite5m, w.cacheWrite1h, w.cacheRead,
    w.output, w.reasoning, w.requests, w.cacheHit, w.perRequest].concat(cost ? [w.cost] : []);
  const rows = t.rows.map((r: Payload) => '<tr>'
    // The span is the tooltip of the label, not a column: the two window rows are the only
    // ones whose bounds are not already spelled out by their name.
    + '<td' + dh(w.period) + ' title="' + esc(r.spanText || '') + '">' + esc(r.label) + '</td>'
    + '<td' + dh(w.usage) + '>' + esc(r.usage) + '</td>'
    + '<td' + dh(w.freshInput) + '>' + esc(r.freshInput) + '</td>'
    + '<td' + dh(w.cacheWrite5m) + '>' + esc(r.cacheWrite5m) + '</td>'
    + '<td' + dh(w.cacheWrite1h) + '>' + esc(r.cacheWrite1h) + '</td>'
    + '<td' + dh(w.cacheRead) + '>' + esc(r.cacheRead) + '</td>'
    + '<td' + dh(w.output) + '>' + esc(r.output) + (r.incomplete
        ? ' <span title="' + tr('output is a lower bound: some requests had no terminal line')
          + '">⚠</span>' : '')
    + '</td>'
    + '<td' + dh(w.reasoning) + '>' + esc(r.reasoning) + '</td>'
    + '<td' + dh(w.requests) + '>' + esc(r.requests) + '</td>'
    + '<td' + dh(w.cacheHit) + '>' + esc(r.cacheHit) + '</td>'
    + '<td' + dh(w.perRequest) + '>' + esc(r.perRequest) + '</td>'
    + (cost ? '<td' + dh(w.cost) + '>' + esc(r.cost) + (r.costPartial
        ? ' <span title="' + tr('some models have no price on file') + '">⚠</span>' : '')
      + '</td>' : '')
    + '</tr>').join('');
  const approx = t.rows.some((r: Payload) => r.approx);
  return '<div class="card"><div class="name">' + esc(t.title) + '</div><div class="scroll"><table>'
    // 2.1.1 audit A5-3: the heads (columnWords()) and the note are tr()'s markup — drawn as they are, not escaped again.
    + '<thead><tr>' + head.map(h => '<th>' + h + '</th>').join('') + '</tr></thead>'
    + '<tbody>' + rows + '</tbody></table></div>'
    + (approx ? '<div class="meta">' + approxNote() + '</div>' : '') + '</div>';
}

/** Where the tokens of a period went — the six counted fields as one bar. */
/** A fixed colour per field, so the same part keeps its colour across providers and updates. */
const PART_CLASS: Record<string, string> = {
  freshInput: 'c1', cacheWrite5m: 'c2', cacheWrite1h: 'c3', cacheRead: 'c4', output: 'c5',
  reasoning: 'c6',
};

/** The three parts the cache chip puts aside; everything else is always drawn. */
const CACHE_PARTS = ['cacheRead', 'cacheWrite5m', 'cacheWrite1h'];

/**
 * A round token count, the way every composition tooltip and caption prints one — in the
 * page's own language, so a tooltip never states in "248,922" what the table beside it prints
 * as "248,9K". This is render.ts's `full()`, unit for unit.
 */
function fullNum(n: number): string {
  return Math.round(n).toLocaleString(LOCALE);
}

/** 'noCache' only when the view model says so; anything else is the full mix. */
function cacheMode(): string {
  return vm.ui && vm.ui.compositionCache === 'noCache' ? 'noCache' : 'all';
}

/**
 * One switch for both bars. Cache reads are an order of magnitude larger than the rest on a
 * normal day, which leaves the other five parts as hairlines; hiding them is the only way to
 * read the mix, and the caption under each bar names what was set aside so the shares cannot
 * be mistaken for shares of everything.
 */
function cacheChips(): string {
  const mode = cacheMode();
  const chip = (value: Payload, label: Payload) => '<button data-act="compositionCache" data-mode="' + value
    + '" aria-pressed="' + (mode === value) + '">' + label + '</button>';
  return '<div class="row"><span class="meta">' + tr('cache') + '</span><span class="wrap">'
    + chip('all', tr('shown')) + chip('noCache', tr('hidden')) + '</span></div>';
}

function compositionBar(c: Payload): string {
  const noCache = cacheMode() === 'noCache';
  // Reasoning is a subset of output; adding it as its own slice would count it twice.
  const counted = c.parts.filter((p: Payload) => p.key !== 'reasoning' && p.tokens > 0);
  const parts = noCache ? counted.filter((p: Payload) => CACHE_PARTS.indexOf(p.key) < 0) : counted;
  // The shares are shares of what is drawn. A bar that kept the old denominator would not
  // add up to its own width, which is why the caption below states what is missing.
  const total = parts.reduce((s: Payload, p: Payload) => s + p.tokens, 0);
  if (!total) return '';
  const cls = (p: Payload) => word(PART_CLASS, p.key) || 'c6';
  const segs = parts.map((p: Payload) => '<i class="cs ' + cls(p) + '" data-w="'
    + ((p.tokens / total) * 100).toFixed(2) + '" title="' + esc(p.text) + ': '
    + fullNum(p.tokens) + ' · ' + Math.round((p.tokens / total) * 100) + ' %"></i>').join('');
  const sum = (keys: Payload) => c.parts.reduce((s: Payload, p: Payload) => s + (keys.indexOf(p.key) >= 0 ? p.tokens : 0), 0);
  // Only the halves that were really set aside are named: a provider that never writes cache
  // would otherwise be told a "0 cache write" the table beside it prints as a dash.
  const read = sum(['cacheRead']);
  const written = sum(['cacheWrite5m', 'cacheWrite1h']);
  // One sentence per case rather than halves added together: which half comes first, and
  // what stands between them, is a translator's decision and not a concatenation's.
  let caption = '';
  if (noCache && read > 0 && written > 0) {
    caption = tr('without cache · {0} tokens cache read and {1} cache write not shown',
                 fullNum(read), fullNum(written));
  } else if (noCache && read > 0) {
    caption = tr('without cache · {0} tokens cache read not shown', fullNum(read));
  } else if (noCache && written > 0) {
    caption = tr('without cache · {0} tokens cache write not shown', fullNum(written));
  }
  return '<div class="meta">' + tr('{0} composition · last 30 days', esc(srcName(c.source))) + '</div>'
    + '<div class="compbar">' + segs + '</div>'
    + '<div class="legend">' + parts.map((p: Payload) => '<span><i class="dot ' + cls(p) + '"></i>'
      + esc(p.text) + '</span>').join('') + '</div>'
    + (caption ? '<div class="meta">' + caption + '</div>' : '');
}

function sTokens(): string {
  const w = columnWords();
  let h = vm.totals.map(totalsTable).join('');
  const bars = vm.composition.map(compositionBar).join('');
  // The switch belongs to the bars, but it must outlive the mode it sets: a range whose only
  // counted tokens are cache tokens draws no bar at all in 'hidden', and a switch that came
  // and went with the bars would take the way back with it.
  const anyParts = vm.composition.some((c: Payload) => c.parts.some((p: Payload) => p.key !== 'reasoning' && p.tokens > 0));
  if (bars || anyParts) h += cacheChips() + bars;
  if (vm.cacheEconomy.length) {
    h += '<div class="scroll"><table><thead><tr><th>' + tr('Cache · last 30 days') + '</th><th>'
      + tr('Hit rate') + '</th>'
      + '<th>' + tr('Realised') + '</th><th>' + tr('Blended $/1M') + '</th></tr></thead><tbody>'
      + vm.cacheEconomy.map((c: Payload) => '<tr><td' + dh(tr('Cache')) + '>'
        + esc(srcName(c.source)) + '</td>'
        + '<td' + dh(tr('Hit rate')) + '>' + esc(c.hitRate) + '</td><td' + dh(tr('Realised')) + '>'
        + esc(c.savedUsd) + (c.partial ? ' ⚠' : '') + '</td><td' + dh(tr('Blended')) + '>'
        + esc(c.blendedPerM) + '</td></tr>').join('')
      + '</tbody></table></div>'
      + '<div class="meta">' + esc(vm.cacheEconomy[0].note) + '</div>';
  }
  const cal = vm.calendar;
  // 1.10 B2 D2: the column counts days — 'Active' alone is a session's state (the Agents tree).
  const active = tr('Active days'), perDay = tr('Avg/day');
  // 2.1.3 R6-4: a period with usage that has no price on file carries the totals rows' lower-bound mark, and so does the
  // month's projection made from it.
  const partial = (p: Payload): string => (p.costPartial
    ? ' <span title="' + tr('some models have no price on file') + '">⚠</span>' : '');
  h += '<div class="scroll"><table><thead><tr><th>' + w.period + '</th><th>' + w.usage + '</th>'
    + (vm.showCost ? '<th>' + w.cost + '</th>' : '') + '<th>' + w.requests + '</th><th>' + active
    + '</th><th>' + perDay + '</th>'
    + '</tr></thead><tbody>'
    + [cal.thisWeek, cal.thisMonth, cal.lastMonth, cal.year].map(p => '<tr>'
      + '<td' + dh(w.period) + '>' + esc(p.label) + '</td><td' + dh(w.usage) + '>'
      + esc(p.usage) + '</td>'
      + (vm.showCost ? '<td' + dh(w.cost) + '>' + esc(p.cost) + partial(p) + '</td>' : '')
      + '<td' + dh(w.requests) + '>' + esc(p.requests) + '</td><td' + dh(active) + '>'
      + esc(p.activeDays)
      + '</td><td' + dh(perDay) + '>' + esc(p.avgPerDay) + '</td></tr>').join('')
    + '</tbody></table></div>';
  if (cal.thisMonth.projection) {
    h += '<div class="meta">' + tr('month projection {0} · {1}',
      esc(cal.thisMonth.projection) + partial(cal.thisMonth), esc(cal.thisMonth.projectionBasis)) + '</div>';
  }
  for (const p of vm.planFactor) {
    h += '<div class="meta">' + esc(p.text) + (p.partial ? ' ⚠ ' + tr('lower bound') : '') + '</div>';
  }
  return h;
}

/**
 * The classes one band is painted with: the provider's hue, the model's rank within that
 * provider and the style the setting chose. The one place a chart colour is decided — the
 * bands and the legend swatches call it alike, so a swatch shows exactly the fill of its band.
 * 1.6 O2: split by main session and subagent, a band also names its part — `sp-main` for rank 0,
 * `sp-sub` for rank 1, the two ranks the split hands out — which is what a forced-colours theme
 * paints it by (see the style), the hue and the pattern being the theme's to remove there. 1.7 D-B:
 * by model, such a theme paints the band by its rank alone, a pattern of its two colours.
 */
function bandStyle(source: string, rank: number | string, style: string, split?: boolean): string {
  const st = style === 'shade' || style === 'both' ? style : 'pattern';
  const s = esc(source), r = esc(rank);
  return 'band s-' + s + '-' + r + ' hue-' + s + ' r' + r + ' st-' + st
    + (split ? (String(rank) === '0' ? ' sp-main' : ' sp-sub') : '');
}

/** The legend's key for the cost line: the halo, the line and one dot, at swatch size. */
const COST_KEY = '<svg class="key" viewBox="0 0 22 10" aria-hidden="true">'
  + '<polyline class="halo" points="1,8 8,3 14,6 21,2"/>'
  + '<polyline class="line" points="1,8 8,3 14,6 21,2"/><circle cx="8" cy="3" r="2.5"/></svg>';

/**
 * A metric as the dropdown and the heat map's chips say it. The value the page posts back
 * stays the id the extension parses; only the word beside it is the reader's (1.12 D3: an
 * English word key for `cacheRead`, as for the range chips).
 */
function metricLabel(metric: Payload): string {
  const m = String(metric === null || metric === undefined ? '' : metric);
  const words: Record<string, string> = {
    usage: plain(tr('usage')), output: plain(tr('output')), cacheRead: plain(tr('cache read')),
    requests: plain(tr('requests')), reasoning: plain(tr('reasoning')), cost: plain(tr('cost')),
  };
  // 2.1.1 audit A5-3: the words as text (plain(tr(…))), escaped once with the id they fall back to.
  return esc(word(words, m) || m);
}

function sChart(): string {
  const c = vm.chart;
  if (!c.days.length) return '<p class="empty">' + tr('No data in this range.') + '</p>';
  const metrics = ['usage', 'output', 'cacheRead', 'requests', 'reasoning', 'cost'];
  const sel = '<select data-act="metric" aria-label="' + tr('chart metric') + '">'
    + metrics.map(m => '<option value="' + m + '"' + (c.metric === m ? ' selected' : '') + '>'
      + metricLabel(m) + '</option>').join('') + '</select>';
  // 1.6 O2: the columns split into each provider's main sessions and subagents instead of its
  // models — the view model's word for what it drew, never a guess of the page's. The chip beside
  // the metric asks the host for the other split; the host keeps it with the rest of the view state.
  const split = c.split === 'agents';
  const splitChip = '<button data-act="chartSplit" aria-pressed="' + split + '">' + tr('subagents') + '</button>';
  const totals = c.days.map((_: Payload, i: Payload) => c.series.reduce((s: Payload, x: Payload) => s + x.values[i], 0));
  // A provider's column total, summed from the same bands the column is drawn from.
  // Keyed by provider id only: a payload names the provider, and a name that is not one of
  // ours is not a key (nor, on an object without a prototype, could it ever reach one).
  const subtotals: Record<string, number[]> = Object.create(null);
  c.series.forEach((s: Payload) => {
    if (SRC_IDS.indexOf(s.source) < 0) return;
    const sub = subtotals[s.source] || (subtotals[s.source] = c.days.map(() => 0));
    s.values.forEach((v: Payload, i: Payload) => { sub[i] += v; });
  });
  const showValues = c.days.length <= 31;
  const cols = c.days.map((d: Payload, i: Payload) => {
    const segs = c.series.map((s: Payload) => {
      const v = s.values[i];
      if (v <= 0) return '';
      // The tooltip names the band the way the legend does — model and provider — and reads
      // its share and its provider's total off the very values the bands are drawn from:
      // nothing is measured a second time here, only divided.
      // 1.10 B4: to a tenth, in the page's own decimal mark ("12,5 % of the day" in German), never grouped (≤ 100).
      const share = (Math.round((v / totals[i]) * 1000) / 10).toLocaleString(LOCALE, { maximumFractionDigits: 1 });
      // A sentence per unit rather than the word "day" slotted into one: the provider is
      // named twice in the same line, which only a whole key can order.
      const name = esc(srcName(s.source));
      const sub = fullNum((subtotals[s.source] || [])[i] || 0);
      // 1.6 O2: a band of the split names its provider in its own label ("Claude Code · subagents"),
      // so its tooltip does not name it a second time before the value.
      const title = split
        ? (c.weekly
          ? tr('{0} · {1} · {2} % of the week · {3} total {4}', esc(s.label), fullNum(v), share, name, sub)
          : tr('{0} · {1} · {2} % of the day · {3} total {4}', esc(s.label), fullNum(v), share, name, sub))
        : c.weekly
          ? tr('{0} · {1} · {2} · {3} % of the week · {1} total {4}', esc(s.label), name, fullNum(v), share, sub)
          : tr('{0} · {1} · {2} · {3} % of the day · {1} total {4}', esc(s.label), name, fullNum(v), share, sub);
      return '<div class="seg ' + bandStyle(s.source, s.rank, c.modelStyle, split) + '" data-bh="'
        + ((v / c.max) * 100).toFixed(2)
        + '" title="' + title
        + '"' + pageDir() + '></div>';
    }).join('');
    // 2.1.3 R3-4: named by its day and total, the title's words — from its content it was named by the value label alone
    // ("629.5K", no day) where one is drawn and by the title where fitChart thinned it away; the label is decoration.
    const name = esc(d + ': ' + fullNum(totals[i]));
    return '<div class="col" data-act="drill" data-day="' + esc(d) + '" tabindex="0" role="button" '
      + 'aria-label="' + name + '" title="' + name + '">'
      + (showValues && totals[i] > 0
         ? '<span class="vlabel" data-i="' + i + '" aria-hidden="true"><i>' + esc(short(totals[i]))
            + '</i></span>' : '')
      + segs + '</div>';
  }).join('');
  const grids = c.ticks.map((t: Payload, i: Payload) => '<div class="grid" data-b="' + ((i + 1) * 25)
    + '"><span>' + esc(short(t)) + '</span></div>').join('');
  let overlay = '';
  if (costLine && c.costLine) {
    const cmax = Math.max.apply(null, c.costLine.concat([0])) || 1;
    const n = c.costLine.length;
    // One point per column, at the column's centre. The columns are n equal flex items with a
    // 2 px gap between them, so the centre of column i sits at (i + 0.5) / n of the plot width
    // give or take a fraction of one gap — nothing an eye can see against a 2 px line.
    const xs = c.costLine.map((_: Payload, i: Payload) => (((i + 0.5) / n) * 100).toFixed(1));
    const ys = c.costLine.map((v: Payload) => (100 - (v / cmax) * 100).toFixed(1));
    const pts = xs.map((x: Payload, i: Payload) => x + ',' + ys[i]).join(' ');
    // The line is drawn twice in one stretched viewBox — the halo first, then the line — and
    // the dots go into a second SVG with no viewBox: placed by percentages of the same box, a
    // circle there is measured in pixels and stays round, where the stretched box would
    // squash it into an ellipse.
    overlay = '<svg class="costline" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">'
      + '<polyline class="halo" points="' + pts + '"/>'
      + '<polyline class="line" points="' + pts + '"/></svg>'
      + '<svg class="costline dots" aria-hidden="true">'
      + xs.map((x: Payload, i: Payload) => '<circle cx="' + x + '%" cy="' + ys[i] + '%" r="2.5"/>').join('')
      + '</svg>';
  }
  // Every label is rendered and carries its own text; which of them survive is decided by
  // fitChart once the browser knows how wide a column actually is.
  const labels = c.labels.map((l: Payload, i: Payload) => '<span data-i="' + i + '" data-l="' + esc(l) + '"><i>'
    + esc(l) + '</i></span>').join('');
  // The legend is grouped by provider — its name, then its bands in rank order — and every
  // swatch wears the classes of its band, so the pattern in the key is the pattern in the bar.
  // 1.6 O2: split by main session and subagent, every label names its provider itself
  // ("Claude Code · main sessions"), and a heading above it would only say the name again.
  let legend = '';
  let group: string | null = null;
  c.series.forEach((s: Payload) => {
    if (!split && s.source !== group) {
      group = s.source;
      legend += '<span class="meta">' + esc(srcName(s.source)) + '</span>';
    }
    legend += '<span><i class="dot ' + bandStyle(s.source, s.rank, c.modelStyle, split) + '"></i>'
      + esc(s.label) + '</span>';
  });
  return '<div class="row"><span class="meta">'
    + (c.weekly ? tr('weekly bars · {0} columns', c.days.length)
                : tr('daily bars · {0} columns', c.days.length))
    + '</span><span class="wrap">' + sel + splitChip
    + (c.costLine ? '<button data-act="costLine" aria-pressed="' + costLine + '">' + tr('cost line')
       + '</button>' : '')
    + '</span></div>'
    // 1.13 A2 rule 1 (§7a Q1): the daily bars, their grid, their cost line and their day axis kept left to right — the
    // first day at the left in every direction; the legend under them is words, in the page's direction.
    + '<div class="plot" dir="ltr">' + grids + '<div class="chart">' + cols + '</div>' + overlay + '</div>'
    + '<div class="axis" dir="ltr">' + labels + '</div>'
    + '<div class="legend">' + legend
    + (costLine && c.costLine ? '<span>' + COST_KEY + tr('API cost (second axis)') + '</span>' : '')
    + '<span>' + tr('click a column for that day') + '</span></div>';
}

function short(n: number): string {
  const a = Math.abs(n);
  // One decimal, in the page's own decimal mark: an axis reading "12.5K" above a table
  // reading "306,5K" is not two styles, it is two numbers. The digits are exactly what
  // toFixed(1) gave, so the English page is unchanged.
  const one = (x: number) => x.toLocaleString(LOCALE, {
    minimumFractionDigits: 1, maximumFractionDigits: 1,
  });
  if (a >= 1e9) return one(n / 1e9) + 'G';
  if (a >= 1e6) return one(n / 1e6) + 'M';
  if (a >= 1e3) return one(n / 1e3) + 'K';
  // Below a thousand the fraction is the reading — a requests or cost tick of 2.5 must not
  // be rounded to 3 — so the same two decimals as before, only in the page's own mark.
  return (Math.round(n * 100) / 100).toLocaleString(LOCALE, { maximumFractionDigits: 2 });
}

/**
 * The model table carries the same columns as the totals table, in the same order and with
 * the same words: a reader who has just read "Write 1h" over the whole range wants to know
 * which model wrote it, and a second table with a third of the columns cannot answer that.
 *
 * There is no Price column. What it held is not a figure but a provenance, and it now hangs
 * on the cost it qualifies: the tooltip of the API cost cell names the rates and where they
 * came from, an unpriced model's cost stays a dash, and a borrowed rate is marked ⚠ — the
 * same mark the footnote at the bottom of the page spells out.
 */
function sModels(): string {
  const m = vm.models;
  if (!m.rows.length) return '<p class="empty">' + tr('No model data in this range.') + '</p>';
  const w = columnWords();
  const cols = [['model', w.model], ['usage', w.usage], ['freshInput', w.freshInput],
    ['cacheWrite5m', w.cacheWrite5m], ['cacheWrite1h', w.cacheWrite1h], ['cacheRead', w.cacheRead],
    ['output', w.output], ['reasoning', w.reasoning], ['requests', w.requests],
    ['cacheHit', w.cacheHit], ['perRequest', w.perRequest]]
    .concat(vm.showCost ? [['cost', w.cost]] : []).concat([['share', w.share]]);
  const head = cols.map(c => '<th class="sortable" data-act="sort" data-key="' + c[0] + '" tabindex="0"'
    + (m.sort.key === c[0] ? ' aria-sort="' + (m.sort.dir === 'asc' ? 'ascending' : 'descending') + '"' : '')
    + '>' + c[1] + '</th>').join('');
  const rows = m.rows.map((r: Payload) => '<tr>'
    + '<td' + dh(w.model) + '>' + esc(r.model)
    + (r.isSub ? ' <span class="meta">' + tr('sub') + '</span>' : '')
    + r.tierMarks.map((x: string) => ' <span class="meta">' + esc(x) + '</span>').join('') + '</td>'
    + '<td' + dh(w.usage) + '>' + esc(r.usageText) + '</td>'
    + '<td' + dh(w.freshInput) + '>' + esc(r.freshInput) + '</td>'
    + '<td' + dh(w.cacheWrite5m) + '>' + esc(r.cacheWrite5m) + '</td>'
    + '<td' + dh(w.cacheWrite1h) + '>' + esc(r.cacheWrite1h) + '</td>'
    + '<td' + dh(w.cacheRead) + '>' + esc(r.cacheRead) + '</td>'
    + '<td' + dh(w.output) + '>' + esc(r.output) + '</td>'
    + '<td' + dh(w.reasoning) + '>' + esc(r.reasoning) + '</td>'
    + '<td' + dh(w.requests) + '>' + esc(r.requests) + '</td>'
    + '<td' + dh(w.cacheHit) + '>' + esc(r.cacheHit) + '</td>'
    + '<td' + dh(w.perRequest) + '>' + esc(r.perRequest) + '</td>'
    + (vm.showCost ? '<td' + dh(w.cost) + ' title="' + esc(r.price) + '">' + esc(r.costText)
        + (r.priced === 'family'
          ? ' <span title="' + tr('priced from a related model (family fallback)') + '">⚠</span>' : '')
      + '</td>' : '')
    + '<td' + dh(w.share) + '>' + esc(r.share) + '</td>'
    + '</tr>' + (r.turnAvg
      // 1.10 P20 (§3 B5 rule 3): the turn line glued — at 260 px the longer translations of D5 (it, pt-br, ja, ru)
      // wrap it, and "~18 h 46 min" broke between the figure and its unit.
      ? '<tr><td colspan="99" class="meta">'
        + glue(r.turnP90 ? tr('Avg turn time {0} · P90 {1}', esc(r.turnAvg), esc(r.turnP90))
                         : tr('Avg turn time {0}', esc(r.turnAvg)))
        + '</td></tr>' : '')).join('');
  const more = m.hidden > 0
    ? '<tr class="more"><td colspan="99">'
      + tr('{0} more — set tokenPace.dashboard.modelRows', esc(m.hidden)) + '</td></tr>' : '';
  return '<div class="scroll"><table><thead><tr>' + head + '</tr></thead><tbody>' + rows + more
    + '</tbody></table></div>';
}

function sHeatmap(): string {
  const h = vm.heatmap;
  // 1.13 A2 rule 1 (§7a Q1): the year strip kept left to right (the oldest week at the left, pinned at its newest,
  // scrollHeat); each square's tooltip, a sentence, in the page's direction.
  const cells = h.weeks.map((w: Payload) => w.days.map((d: Payload) => '<i class="'
    + (d.level === null ? 'out' : 'l' + esc(d.level)) + '" title="' + esc(d.text) + '"' + pageDir() + '></i>').join('')).join('');
  return '<div class="row"><span class="meta">'
    + tr('streak {0} · longest {1} · active {2}', esc(h.streak), esc(h.longestStreak), esc(h.activeDays))
    + (h.peakDay ? ' · ' + tr('peak {0} ({1})', days(esc(h.peakDay.day)), esc(h.peakDay.text)) : '')
    + (h.variability
       ? ' · ' + tr('CV {0} · {1} spiky day(s)', esc(h.variability.cv), esc(h.variability.spikyDays))
       : '')
    + '</span><span class="wrap">'
    + ['usage', 'cost'].map(m => '<button data-act="heatmapMetric" data-metric="' + m
      + '" aria-pressed="' + (h.metric === m) + '">' + metricLabel(m) + '</button>').join('')
    + '</span></div>'
    + '<div class="heat" dir="ltr">' + cells + '</div>'
    + '<div class="legend"><span>' + tr('less') + '</span><span><i class="dot l1"></i>'
    + '<i class="dot l2"></i><i class="dot l3"></i>'
    + '<i class="dot l4"></i></span><span>' + tr('more') + '</span>'
    + '<span>' + (h.firstDay ? tr('dotted = outside coverage (before {0})', days(esc(h.firstDay)))
                             : tr('dotted = outside coverage'))
    + '</span></div>';
}

/** The two clocks the hour strip can be read in. */
function zoneLabel(zone: string): string {
  return zone === 'utc' ? tr('utc') : zone === 'local' ? tr('local') : esc(zone);
}

function sHours(): string {
  const p = vm.hours;
  const max = Math.max.apply(null, p.profile.map((x: Payload) => x.value).concat([0])) || 1;
  // 1.13 A2 rule 1 (§7a Q1): the hour strip, its hours and the weekday × block grid kept left to right (00 at the left);
  // the tooltips and the weekdays, words, in the page's direction (pageDir).
  const bars = p.profile.map((x: Payload) => '<div class="hb' + (x.value > 0 ? '' : ' none') + '" data-bh="'
    + (x.value > 0 ? Math.max(1, (x.value / max) * 100).toFixed(2) : '0') + '" title="'
    + esc(String(x.hour).padStart(2, '0') + ':00 · ' + x.text) + '"' + pageDir() + '></div>').join('');
  // The strip needs its own hours: the 00–04 … row below belongs to the weekday grid and is
  // offset by that grid's 28 px label column, so reading it as this axis is off by a block.
  const hourAxis = '<div class="axis" dir="ltr">' + p.profile.map((x: Payload, i: Payload) => '<span>'
    + (i % 6 === 0 ? esc(String(x.hour).padStart(2, '0')) : '') + '</span>').join('') + '</div>';
  const gmax = Math.max.apply(null, p.grid.map((c: Payload) => c.value || 0).concat([0])) || 1;
  const blocks = ['00–04', '04–08', '08–12', '12–16', '16–20', '20–24'];
  let grid = '<div class="hgrid" dir="ltr"><span></span>'
    + blocks.map(b => '<span class="meta">' + b + '</span>').join('');
  for (let d = 0; d < 7; d++) {
    grid += '<span class="meta"' + pageDir() + '>' + esc(p.weekdayLabels[d] || String(d + 1)) + '</span>';
    for (let b = 0; b < 6; b++) {
      const cell = p.grid.find((c: Payload) => c.weekday === d && c.block === b) || { value: null, samples: 0 };
      const lvl = cell.value === null ? 'none'
        : 'l' + Math.max(1, Math.ceil((cell.value / gmax) * 4));
      grid += '<i class="' + lvl + '" title="' + (cell.value === null
        ? tr('no usage in this block')
        : tr('{0} tokens over {1} day(s)', fullNum(cell.value), esc(cell.samples)))
        + '"' + pageDir() + '></i>';
    }
  }
  grid += '</div>';
  return '<div class="row"><span class="meta">'
    + (p.peakHour === null
       ? tr('no hour data · {0} day(s)', esc(p.days))
       : tr('peak {0}:00 · {1} day(s)', esc(String(p.peakHour).padStart(2, '0')), esc(p.days)))
    + '</span><span class="wrap">'
    + ['local', 'utc'].map(z => '<button data-act="hourZone" data-zone="' + z + '" aria-pressed="'
      + (p.zone === z) + '">' + zoneLabel(z) + '</button>').join('') + '</span></div>'
    + '<div class="hours" dir="ltr">' + bars + '</div>' + hourAxis
    + (p.note ? '<div class="meta">' + esc(p.note) + '</div>' : '')
    // The caption carries what the grid stands on. A picture whose thin weeks look exactly
    // like its thick ones has to say which it is, in the same line that names it.
    + '<div class="meta">' + tr('by weekday and four-hour block · {0}', esc(p.basis.text)) + '</div>'
    + grid
    + '<div class="legend"><span>' + tr('hatched: no usage in that block') + '</span></div>';
}

/**
 * One Records table. The share is the share of the range, and the detail beside a label is
 * the quieter half of it — the provider of a model, the session count of a project.
 */
function recordTable(head: string, rows: Payload[]): string {
  if (!rows.length) return '';
  const cost = vm.showCost;
  const w = columnWords();
  // 2.1.1 audit A5-3: `head` is tr()'s markup (its three callers), drawn as it is like the other heads.
  return '<div class="card"><div class="name">' + head + '</div>'
    + '<div class="scroll"><table><thead><tr><th>' + head + '</th><th>' + w.usage + '</th>'
    + '<th>' + w.share + '</th>' + (cost ? '<th>' + w.cost + '</th>' : '') + '</tr></thead><tbody>'
    + rows.map(function (r) {
      // 1.14 Review 2 F3: a top project's label and a top session's project (its detail) as the Projects table draws them.
      return '<tr><td' + dh(head) + '>' + projectLabelOf(r.projectKey, r.label)
        + (r.detail ? ' <span class="meta">' + projectLabelOf(r.detailProjectKey, r.detail) + '</span>' : '')
        + '</td><td' + dh(w.usage) + '>' + esc(r.usage) + '</td><td' + dh(w.share) + '>'
        + esc(r.share)
        + '</td>' + (cost ? '<td' + dh(w.cost) + '>' + esc(r.cost) + '</td>' : '') + '</tr>';
    }).join('') + '</tbody></table></div></div>';
}

/**
 * 1.11 B6: one of the Records' four tables of 1.11 — a card with its title and a table whose every cell
 * carries its column's name for the stacked layout (dh()). `heads` are page words (markup already), `rows`
 * the cells as markup, built by the caller from the view model's figures through esc(). No rows, no table:
 * the line that stands for an empty one is among the section's notes, as the view model gives it.
 */
function recordsTable(title: string, heads: string[], rows: string[][]): string {
  if (!rows.length) return '';
  return '<div class="card"><div class="name">' + title + '</div>'
    + '<div class="scroll"><table class="rec-t"><thead><tr>' + heads.map((x) => '<th>' + x + '</th>').join('')
    + '</tr></thead><tbody>'
    + rows.map((cells) => '<tr>' + cells.map((c, i) => '<td' + dh(heads[i]) + '>' + c + '</td>').join('') + '</tr>').join('')
    + '</tbody></table></div></div>';
}

/**
 * 1.11 B6: a figure of a Records table as the page prints it — escaped, each ISO day on one line (days()), each
 * number with its unit (glue()); '–' for a figure the view model does not have.
 */
function recordFigure(v: Payload): string {
  return typeof v === 'string' && v !== '' ? glue(days(esc(v))) : '–';
}

/** The rows of a Records table of 1.11 that are rows: objects, nothing else of a payload. */
function recordRows(v: Payload): Payload[] {
  return Array.isArray(v) ? v.filter((x: Payload) => !!x && typeof x === 'object') : [];
}

/**
 * 1.11 B1–B3, B6: the four tables of 1.11 under the three top tables — the most expensive days, the longest and
 * the largest Claude Code sessions, the hours with the most cache written. A figure that is a lower bound carries
 * the page's mark of one (lbMark: the ⚠ for the eye, titled with why, "lower bound" in words for a screen reader);
 * a day's why is the section's ⚠ legend — the first of the notes whenever a day is marked (the view model's order).
 * The cost column follows `tokenPace.showCost` as in every table of the page, and its head the rates (columnWords).
 */
function newRecordTables(r: Payload): string {
  const w = columnWords();
  const cost = vm.showCost;
  const notes = Array.isArray(r.recordNotes) ? r.recordNotes : [];
  const legend = typeof notes[0] === 'string' ? esc(notes[0]) : '';
  const day = tr('Day'), time = tr('Time'), hour = tr('Hour'), written = tr('Cache written'), of1h = tr('Of it 1 h');
  const session = tr('Session'), started = tr('Started'), models = tr('Models');
  let h = recordsTable(tr('Most expensive days'), [day, w.cost, w.usage],
    recordRows(r.costDays).map((d) => [recordFigure(d.day), recordFigure(d.cost) + (d.floor === true ? lbMark(legend) : ''),
      recordFigure(d.usage)]));
  const sessionRows = (list: Payload, largest: boolean): string[][] => recordRows(list).map((s) => (largest
    ? [recordFigure(s.name), recordFigure(s.usage), recordFigure(s.time), recordFigure(s.start)]
    : [recordFigure(s.name), recordFigure(s.time), recordFigure(s.usage), recordFigure(s.start)]));
  h += recordsTable(tr('Longest sessions'), [session, time, w.usage, started], sessionRows(r.longestSessions, false));
  h += recordsTable(tr('Largest sessions'), [session, w.usage, time, started], sessionRows(r.largestSessions, true));
  h += recordsTable(tr('Hours with the most cache written'), [hour, written, of1h].concat(cost ? [w.cost] : []).concat([models]),
    recordRows(r.cacheHours).map((c) => [recordFigure(c.hour), recordFigure(c.written), recordFigure(c.written1h)]
      .concat(cost ? [recordFigure(c.cost) + (c.floor === true ? lbMark(tr('some models have no price on file')) : '')] : [])
      .concat([recordFigure(c.models)])));
  return h;
}

/**
 * The extremes of the selected range.
 *
 * Nothing here is compared against a limit, because none of these figures has one: a peak day
 * is the busiest day *on record*, a streak is a run of days with usage inside the range, and
 * the shares are shares of the range. The two lower tables need attribution, and say so rather
 * than standing empty.
 *
 * 1.11 B4: while the host is still reading the transcripts the section is the one sentence (`reading`) and
 * nothing else — no record read from a half-read history. 1.11 B6: the four tables of 1.11 after the three top
 * tables, then every note of the section.
 */
function sRecords(): string {
  const r = vm.records;
  if (!r) return '<p class="empty">' + tr('No records yet.') + '</p>';
  if (typeof r.reading === 'string' && r.reading !== '') return '<p class="empty">' + esc(r.reading) + '</p>';
  let h = '';
  const peak = r.peakDay
    ? tr('Peak day {0} · {1}', days(esc(r.peakDay.day)), esc(r.peakDay.usage))
      + (vm.showCost && r.peakDay.cost !== '–'
         ? ' · ' + esc(r.peakDay.cost) + (r.peakDay.costPartial ? ' ⚠' : '') : '')
    : tr('Peak day {0}', '–');
  // Singular and plural are two sentences, not a letter added to one.
  const streak = r.streak
    ? (r.streak.days === 1
       ? tr('Longest streak {0} day · {1} → {2}', r.streak.days, days(esc(r.streak.from)), days(esc(r.streak.to)))
       : tr('Longest streak {0} days · {1} → {2}', r.streak.days, days(esc(r.streak.from)), days(esc(r.streak.to))))
    : tr('Longest streak {0}', '–');
  h += '<div class="card"><div class="row"><span class="name">' + peak + '</span>'
    + '<span class="meta">' + streak + '</span></div></div>';
  h += recordTable(tr('Model'), r.topModels);
  if (r.attributionOn) {
    h += recordTable(tr('Project'), r.topProjects);
    h += recordTable(tr('Session'), r.topSessions);
  } else {
    h += '<p class="empty">' + tr('Top projects and sessions need tokenPace.attribution.') + '</p>';
  }
  h += newRecordTables(r);
  const notes = [r.note, r.sessionNote].concat(Array.isArray(r.recordNotes) ? r.recordNotes : [])
    .filter((n: Payload) => typeof n === 'string' && n !== '');
  if (notes.length) {
    h += '<ul class="meta">' + notes.map(n => '<li>' + glue(days(esc(n))) + '</li>').join('') + '</ul>';
  }
  return h;
}

/**
 * The tools of the range, busiest first.
 *
 * No bar and no limit: a tool call has neither, and a bar beside a count invites a reading
 * of "how full is it" that nothing here can answer. The share is the share of the calls
 * counted in this range; the notes below say since when that counting has been happening and
 * whether a day hit the per-day name cap.
 */
function sTools(): string {
  const t = vm.tools;
  if (!t) return '<p class="empty">' + tr('No tool calls counted.') + '</p>';
  const w = columnWords();
  const tool = tr('Tool'), calls = tr('Calls'), models = tr('Models');
  let h = '';
  if (t.rows.length) {
    h += '<div class="scroll"><table><thead><tr><th>' + tool + '</th><th>' + calls + '</th><th>'
      + w.share + '</th>'
      + '<th>' + models + '</th></tr></thead><tbody>'
      + t.rows.map(function (r: Payload) {
        return '<tr><td' + dh(tool) + '>' + esc(r.name)
          + (r.sources ? ' <span class="meta">' + esc(r.sources) + '</span>' : '')
          + '</td><td' + dh(calls) + '>' + esc(r.callsText) + '</td>'
          + '<td' + dh(w.share) + '>' + esc(r.share) + '</td>'
          + '<td' + dh(models) + '>' + esc(r.models) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
    h += '<div class="meta">' + tr('{0} call(s) · {1} distinct tool(s)', esc(t.totalText), t.distinct)
      + (t.hidden ? ' · ' + tr('{0} more not listed', t.hidden) : '') + '</div>';
  } else {
    h += '<p class="empty">' + tr('No tool call counted in this range.') + '</p>';
  }
  if (t.notes.length) {
    h += '<ul class="meta">' + t.notes.map((n: Payload) => '<li>' + glue(days(esc(n))) + '</li>').join('') + '</ul>';
  }
  return h;
}

/**
 * The budgets the reader configured.
 *
 * A budget is the one limit in this panel that nobody had to guess: it was typed into the
 * settings. So the bar is drawn against *that* number and against nothing else, the money
 * rows keep the tilde and the warning sign the cost column has (an unpriced model makes a spend a lower
 * bound, and a lower bound makes the share one too), and a period with no local data at all
 * shows a dash — a budget at "0 %" would claim a quiet week when the history may simply not
 * have been read yet. Nothing is summed across rows: dollars and tokens are two questions.
 *
 * "No budget configured" is therefore only ever said about an empty setting: a budget that
 * cannot be measured — money while the cost column is off — still has its row, all dashes,
 * with the responsible setting named under it.
 */
function sBudget(): string {
  const rows = vm.budgets || [];
  if (!rows.length) {
    return '<p class="empty">'
      + tr('No budget configured. tokenPace.budgets takes your own limit per provider, period and unit.')
      + '<br><button data-act="cmd" data-id="tokenPace.openSettings">' + tr('Open settings')
      + '</button></p>';
  }
  return rows.map(function (b: Payload) {
    const share = b.share === null || b.share === undefined ? null : b.share;
    const cls = b.over ? 'warn' : 'neutral';
    let h = '<div class="card"><div class="row"><span class="name">' + esc(b.label)
      + (b.partial ? ' ⚠' : '') + '</span><span class="meta">' + esc(b.shareText)
      + (b.over ? ' · ' + tr('over') : '') + '</span></div>'
      + '<div class="win"><div class="win-top"><span>'
      + tr('{0} of {1}', esc(b.usedText), esc(b.limitText))
      + '</span><b>' + esc(b.from) + rangeArrow() + esc(b.last) + '</b></div>';
    // No denominator, no bar: a null share is a period we have not read, not an empty one.
    if (share !== null) {
      h += bar(share, cls, null, null,
        { now: Math.round(share), max: 100,
          text: plain(tr('{0}: {1} of {2}', esc(b.label), esc(b.usedText), esc(b.limitText))) });
    }
    h += '</div>';
    const meta = [
      // Why a row is all dashes: a budget is never dropped for being unmeasurable, so the
      // card has to name the switch that is in the way instead of showing a blank card.
      b.unmeasurable || null,
      b.projectedText ? plain(tr('projected {0} by {1}', esc(b.projectedText), esc(b.last))) : null,
      b.projectionBasis,
    ].filter(Boolean).join(' · ');
    if (meta) {
      h += '<div class="meta' + (b.projectedOver ? ' warn' : '') + '">' + esc(meta) + '</div>';
    }
    return h + '</div>';
  }).join('')
    + '<div class="meta">'
    + tr('A budget is your own number. USD is the hypothetical API equivalent, not a bill, and no budget is ever added to another.')
    + '</div>';
}

function sHistory(): string {
  if (!vm.retro.length) return '<p class="empty">' + tr('No cycles on file yet.') + '</p>';
  // 1.10 B5 rule 3: the view model's retrospective, each number kept with its unit.
  return '<ul>' + vm.retro.map((r: Payload) => '<li><b>' + srcLabel(r.source, r.label) + '</b>: '
    + glue(esc(r.text)) + '</li>').join('') + '</ul>';
}

function sProjects(): string {
  if (!vm.projects.enabled) {
    return '<p class="empty">' + tr('Project attribution is off (tokenPace.attribution).') + '</p>';
  }
  if (!vm.projects.rows.length) return '<p class="empty">' + tr('No project data yet.') + '</p>';
  // 1.14 A5 rule 2 (§3 A4 rule 2): the range's buckets by project — Project · Usage · Cost (showCost only) · Requests ·
  // Cache hit · Share · Sessions · Last activity; the cost column the words and marks of the other cost columns (the
  // lower bound's ⚠ with the totals' words, the family fallback's with the models table's), the price date and sources
  // in the page's footnotes as for every cost column (footnotesFor — the one place the price date is stated).
  const w = columnWords();
  const cost = vm.showCost === true;
  const project = tr('Project'), sessions = tr('Sessions'), last = tr('Last activity');
  const note = typeof vm.projects.note === 'string' && vm.projects.note ? vm.projects.note : '';
  // Review 2 F8: the folded line counts the store's folded projects, not the table's rows — under a pressed project chip the
  // table lists the chosen projects only, and the line would read as if they were short of some; it is drawn without one.
  const folded = pressedProjects().length === 0 && vm.projects.folded && typeof vm.projects.folded.text === 'string'
    ? vm.projects.folded.text : '';
  const head = [project, w.usage].concat(cost ? [w.cost] : []).concat([w.requests, w.cacheHit, w.share, sessions, last]);
  const rows = vm.projects.rows.map((p: Payload) => '<tr><td' + dh(project) + '>' + projectName(String(p.key), String(p.project)) + '</td>'
    + '<td' + dh(w.usage) + '>' + esc(p.usage) + '</td>'
    + (cost ? '<td' + dh(w.cost) + '>' + esc(p.cost)
      + (p.costLowerBound ? ' <span title="' + tr('some models have no price on file') + '">⚠</span>' : '')
      + (p.costFamily ? ' <span title="' + tr('priced from a related model (family fallback)') + '">⚠</span>' : '')
      + '</td>' : '')
    + '<td' + dh(w.requests) + '>' + esc(p.requests) + '</td>'
    + '<td' + dh(w.cacheHit) + '>' + esc(p.cacheHit) + '</td><td' + dh(w.share) + '>' + esc(p.share) + '</td>'
    // §3 A9: the sessions' lower bound — "⚠ 12" — carries its words as a title and, below the table, as text.
    + '<td' + dh(sessions) + '>' + (p.sessionsLowerBound && note
      ? '<span title="' + esc(note) + '">' + esc(p.sessions) + '</span>' : esc(p.sessions)) + '</td>'
    + '<td' + dh(last) + '>' + days(esc(p.lastActive)) + '</td></tr>').join('');
  return '<div class="scroll"><table><thead><tr>' + head.map(h => '<th>' + h + '</th>').join('') + '</tr></thead><tbody>'
    + rows + '</tbody></table></div>'
    // §3 A9: a title is not read by every reader — the lower bound's words stand under the table too, after its mark.
    + (note && vm.projects.rows.some((p: Payload) => p.sessionsLowerBound) ? '<div class="meta">⚠ ' + esc(note) + '</div>' : '')
    // §3 A3 rule 1: the list is short, never silently — the folded projects' count and the cap, in the dim tone.
    + (folded ? '<div class="meta">' + esc(folded) + '</div>' : '');
}

function sSessions(): string {
  if (!vm.sessions.enabled) {
    return '<p class="empty">' + tr('Session attribution is off (tokenPace.attribution).') + '</p>';
  }
  if (!vm.sessions.rows.length) return '<p class="empty">' + tr('No session data yet.') + '</p>';
  const w = columnWords();
  const session = tr('Session'), project = tr('Project'), started = tr('Started');
  const duration = tr('Duration'), cache = tr('Cache');
  return '<div class="scroll"><table><thead><tr><th>' + session + '</th><th>' + project + '</th><th>'
    + started + '</th>'
    + '<th>' + duration + '</th><th>' + w.usage + '</th><th>' + w.requests + '</th><th>' + cache
    + '</th></tr></thead><tbody>'
    + vm.sessions.rows.map((s: Payload) => '<tr><td' + dh(session) + '>' + esc(s.session)
      + (s.isSub ? ' <span class="meta">' + tr('sub') + '</span>' : '') + '</td>'
      // 1.14 Review 2 F3: a folder's name or pseudonym as the Projects table draws it — one left-to-right unit (projectName).
      + '<td' + dh(project) + '>' + projectLabelOf(s.projectKey, s.project) + '</td><td' + dh(started) + '>'
      + days(esc(s.started))
      // 1.10 B5 rule 3: a stacked cell wraps; its duration and cache state keep each number with its unit.
      + '</td><td' + dh(duration) + '>' + glue(esc(s.duration)) + '</td><td' + dh(w.usage) + '>'
      + esc(s.usage)
      + '</td><td' + dh(w.requests) + '>' + esc(s.requests) + '</td><td' + dh(cache) + '>'
      + glue(esc(s.cacheState || '–')) + '</td></tr>').join('')
    + '</tbody></table></div>';
}

/**
 * 2.0 C3 (R-P3-115-source-age-glue): a quota source's age in the Data quality section — "poll 2 min", "cache 24 min" — is
 * built here, not a key, so neither FIGURE_LABEL_KEYS nor a translation can keep it whole: the source's name and its figure
 * by a no-break space, the figure and its unit by glue() (1.10's unit rule). The line breaks between two sources (" · "),
 * never inside one (at 260 px "poll" ended a line and "2 min" began the next).
 */
function sourceAge(minutes: number): string {
  return '\u00a0' + glue(minutes + ' min');
}

function sDataQuality(): string {
  const d = vm.dataQuality;
  const li = [];
  li.push(tr('Roots: {0} · {1} file(s)',
    d.roots.length ? listOf(d.roots.map(esc)) : tr('none'), d.files));
  li.push(tr('Coverage {0} → {1} · {2} hour / {3} day / {4} month buckets · snapshot {5} KB',
    days(esc(d.oldestDay || '–')), days(esc(d.newestDay || '–')),
    d.buckets.hour, d.buckets.day, d.buckets.month, Math.round(d.snapshotBytes / 1024)));
  li.push(tr('Lower bound share {0}', esc(d.lowerBoundShare))
    + (d.unpricedModels.length ? ' · ' + tr('unpriced: {0}', listOf(d.unpricedModels.map(esc))) : '')
    + (d.familyPriced.length ? ' · ' + tr('family-priced: {0}', listOf(d.familyPriced.map(esc))) : ''));
  // 1.6 N7: the subagent tokens of the last seven days counted two ways, and why the two differ.
  // The figures and the note are the view model's; only the two labels are the page's.
  const ag = d.agents;
  if (ag && typeof ag.records === 'string' && typeof ag.buckets === 'string') {
    li.push(tr('Agent entries, last 7 days') + ': ' + esc(ag.records) + ' · '
      + tr('Subagent tokens in the hour buckets, last 7 days') + ': ' + esc(ag.buckets)
      + (typeof ag.note === 'string' && ag.note ? '<div class="meta agnote">' + esc(ag.note) + '</div>' : ''));
  }
  li.push(tr('Retention {0} d hourly · {1} d daily · {2} d quota history',
    d.retention.hourDays, d.retention.days, d.retention.historyDays));
  li.push(tr('Quota history {0} samples · {1} KB · oldest {2}',
    d.history.samples, Math.round(d.history.bytes / 1024), days(esc(d.history.oldest || '–'))));
  for (const q of d.quota) {
    li.push(tr('Sources {0}: {1}', esc(q.source), q.candidates.length
      ? q.candidates.map((c: Payload) => esc(c.id) + (c.ok
          ? (c.ageSec === null ? ' ' + tr('ok') : sourceAge(Math.round(c.ageSec / 60)))
          : ' ' + esc(c.problem || tr('unavailable')))).join(' · ')
      : tr('no source answered')));
    if (q.drift.length) {
      li.push(tr('Fields reported but not rendered ({0}): {1}',
        esc(q.source), listOf(q.drift.map(esc))));
    }
  }
  for (const c of d.calibration) {
    li.push(tr('Calibration {0} {1}: {2}', esc(c.source), esc(c.windowId), esc(c.text)));
  }
  if (d.bridge) li.push(tr('Status line: {0}', esc(d.bridge)));
  li.push(tr('Consent: {0} · {1} · attribution {2} · v{3}',
    esc(d.consent), esc(d.leader), esc(d.attribution), esc(d.version)));
  // 1.15 B2 (R-P9-114-dataquality-folded, §7a Q14): the projects folded into "other projects" — the view model's sentence,
  // translated by the host (1.14's two keys), after the Consent line as the text views print it; under a project filter
  // too (it speaks of the store, not of the filtered figures). None under attribution none: the view model has none.
  if (typeof d.projectsFolded === 'string' && d.projectsFolded) li.push(esc(d.projectsFolded));
  // 2.0 §3 B4 rule 5, B10: the providers' retention sentences and what the Gemini CLI reader set aside — the view model's.
  if (Array.isArray(d.notes)) for (const n of d.notes) if (typeof n === 'string' && n) li.push(esc(n));
  // 1.10 B5 rule 3: every line's numbers kept with their units ("45 d", "2 min", "3 %").
  return '<ul>' + li.map(x => '<li>' + glue(x) + '</li>').join('') + '</ul>'
    + '<div class="wrap">'
    + '<button data-act="cmd" data-id="tokenPace.copyDiagnostics">' + tr('copy diagnostics') + '</button>'
    + '<button data-act="cmd" data-id="tokenPace.exportCsv">' + tr('export CSV') + '</button>'
    + '<button data-act="cmd" data-id="tokenPace.exportJson">' + tr('export JSON') + '</button>'
    + '<button data-act="cmd" data-id="tokenPace.copySummary">' + tr('copy summary') + '</button>'
    + '<button data-act="cmd" data-id="tokenPace.clearStoredData">' + tr('clear stored data') + '</button>'
    + '</div>';
}

function sDrill(): string {
  if (!vm.drill) return '';
  const w = columnWords();
  return '<h2>' + tr('Day {0}', days(esc(vm.drill.day))) + '</h2>'
    + '<div class="scroll"><table><thead><tr><th>' + w.model + '</th><th>' + w.usage + '</th><th>'
    + w.requests + '</th>'
    + (vm.showCost ? '<th>' + w.cost + '</th>' : '') + '</tr></thead><tbody>'
    + vm.drill.models.map((m: Payload) => '<tr><td' + dh(w.model) + '>' + esc(m.model) + '</td>'
      + '<td' + dh(w.usage) + '>' + esc(m.usageText) + '</td><td' + dh(w.requests) + '>'
      + esc(m.requests)
      + '</td>' + (vm.showCost ? '<td' + dh(w.cost) + '>' + esc(m.costText) + '</td>' : '')
      + '</tr>').join('')
    + (vm.drill.sessions.length
       ? vm.drill.sessions.map((s: Payload) => '<tr><td colspan="99" class="meta">' + esc(s.session) + ' · '
         + esc(s.project) + ' · ' + esc(s.usage) + '</td></tr>').join('') : '')
    + '</tbody></table></div>'
    + '<button data-act="drill" data-day="">' + tr('close') + '</button>';
}

// -- agents -----------------------------------------------------------------
//
// The Agents section: the agents that run now, as a list on top, and the Claude Code sessions
// of the last seven days, the workflow runs inside them and the agents they spawned, as one
// tree under it — collapsed, the sessions only, until the reader opens a node. Every word and
// figure a row shows is the view model's — the label, the usage, the duration, the state and
// the sentence that derives it, the tally of the agents below a node — and so is every row of the
// details panel. What is decided here is the structure, which nodes are open and which one is
// selected, and one thing a view model cannot deliver: a clock that moves between two pushes.
// 1.6 L1: and the keyboard — the tree is WAI-ARIA's tree pattern, one stop of the Tab key with
// roving tabindex on its items (agentTab, agentRove), the pattern's keys (agentKeyMove), the focus
// found again by key after a push (keepFocus, restoreFocus).

/**
 * The states a node can be drawn in. A state this build does not know is drawn as unknown.
 * `stopped` (1.6): the parent recorded a stop — an end, but no failure.
 */
const AGENT_STATES = ['running', 'done', 'failed', 'stopped', 'unknown', 'active', 'idle'];
/**
 * The kinds of node. Only these ever reach a class name. `noreply` (1.6 D4): a run's collector —
 * the run's agents without a counted reply, counted in one row, never listed. `group` (1.7 F2): the
 * earlier sessions — every session that is not active, in one row after the active ones: a
 * container with no state, no glyph and no details, which a click and Enter open and close.
 */
const AGENT_KINDS = ['session', 'workflow', 'agent', 'pending', 'noreply', 'group'];
/**
 * 1.7 F4: the states whose colour a row's name wears — green done, yellow unknown, red failed, blue
 * running (the stylesheet's `--ag-c-<state>`) — and the kinds of row that wear one: an agent, a
 * launch, a run and a collector, each a thing with an outcome. A stop, a superseded attempt, a
 * session and the group of earlier sessions wear none (agentColour).
 */
const AGENT_COLOUR_STATES = ['done', 'unknown', 'failed', 'running'];
const AGENT_COLOUR_KINDS = ['agent', 'pending', 'workflow', 'noreply'];
/**
 * 1.7 F4: what a part of a tally counts (`TallyTone` in src/agentTree.ts) — only these ever reach a
 * class name (`ag-tt-<tone>`); the stylesheet colours done, failed, running and unknown.
 */
const TALLY_TONES = ['started', 'done', 'failed', 'retried', 'stopped', 'running', 'unknown'];
/**
 * Far deeper than the tree builder ever nests (MAX_TREE_DEPTH in src/agentTree.ts, with the
 * session and the workflow run above it), so the guard only ever stops a payload that is not a
 * tree the builder made.
 */
const AGENT_MAX_DEPTH = 24;
/**
 * 1.6 P7b: the least room, in the name's font size, an agent's model that gives way keeps on its
 * row: its dot with a space either side and the ellipsis, " · …" (11.6 + 13 px at 13 px). With
 * less it is taken off the name whole (fitAgentNames).
 */
const AGENT_MODEL_ROOM_EM = 1.9;
/**
 * 1.6 O4: the least room, in the figures' font size, the agent hook's marker keeps on a figures'
 * line too narrow for all of it — its first word and the line's ellipsis, "waiting …". With that
 * much it gives way on the ellipsis, after every part behind it is off the line; with less it is
 * taken off whole, as any part (fitAgentFigures). The usage in front of it always stays.
 */
const AGENT_HOOK_ROOM_EM = 4;
/**
 * 1.6 D10: whether a row of the tree — and of the running list — marks an output that is a lower
 * bound with ⚠, inside its usage figure, titled with the view model's reason ("⚠ lower bound — 2
 * of 41 replies unfinished"). Off, the rows carry no mark and the details' Output note alone says
 * it (the markdown marks its lines either way). On since 1.6 P7: the lead's call on the screenshot
 * check of 1.6 §3 D10 (§7a Q5) — six of 22 rows marked, none taller, the mark in the figures' line
 * where it does not compete with the glyphs. This one line turns it off again.
 */
const ROW_LOWER_BOUND_MARK: boolean = true;

function agentState(v: Payload): string {
  return AGENT_STATES.indexOf(v) >= 0 ? String(v) : 'unknown';
}

/**
 * A node's state in words, for the title of its glyph. Built on the call, like displayWords(),
 * because the words are the reader's language. Only a session is active or idle, and its words
 * name it; the other five are the states of an agent, a workflow run or a pending launch.
 */
function agentStateWord(state: string): string {
  const words: Record<string, string> = {
    running: tr('running'), done: tr('done'), failed: tr('failed'), stopped: tr('stopped'), unknown: tr('unknown'),
    active: tr('active session'), idle: tr('idle session'),
  };
  return word(words, state);
}

/**
 * The title of a state glyph. A state the tree builder inferred carries the tilde every
 * estimate on this page carries, and says it was derived; one the parent or the workflow
 * journal recorded says so instead. A node that does not say which it is gets the tilde: a
 * state is only ever called recorded when the view model says it was.
 */
function agentStateTitle(state: string, derived: Payload): string {
  const w = agentStateWord(state);
  return derived === false ? tr('{0} · recorded', w) : '~' + tr('{0} · derived', w);
}

/**
 * A node's state for a screen reader (1.6 N9): "running, derived", "done, recorded" — words, as
 * the title says them for the eye ("~running · derived"), without the tilde a screen reader would
 * read as a sign. A node that does not say which it is counts as derived, as its title does.
 */
function agentStateSpoken(state: string, derived: Payload): string {
  const w = agentStateWord(state);
  return derived === false ? tr('{0}, recorded', w) : tr('{0}, derived', w);
}

/**
 * 1.7 F4: the class that gives a row's name the colour of its state — ` ag-c-done`, ` ag-c-failed`,
 * ` ag-c-running`, ` ag-c-unknown` — on the row of an agent, a launch, a run or a collector in one
 * of those four states that no later attempt superseded; nothing for any other row. The colour is
 * never alone: the glyph beside the name, its label and the state's word say the same.
 */
function agentColour(kind: string, state: string, superseded: boolean): string {
  return !superseded && AGENT_COLOUR_KINDS.indexOf(kind) >= 0 && AGENT_COLOUR_STATES.indexOf(state) >= 0 ? ' ag-c-' + state : '';
}

/**
 * The glyph itself is drawn by the stylesheet from the state class, so it never ends up in the
 * copied text of the page; the image role and its label are what a screen reader gets instead —
 * the state in words (1.6 N9), where the title keeps the page's "~running · derived". An attempt
 * the workflow journal superseded (1.6 D7) keeps its own glyph — dimmed with its row — and its
 * title and label say why it is dimmed.
 */
function agentGlyph(state: string, derived: Payload, superseded = false): string {
  const why = superseded ? tr('superseded by a later attempt') : '';
  const title = agentStateTitle(state, derived) + (why ? ' · ' + why : '');
  const spoken = agentStateSpoken(state, derived) + (why ? ', ' + why : '');
  return '<span class="ag-st ag-' + esc(state) + '" role="img" aria-label="' + spoken + '" title="'
    + title + '"></span>';
}

/** A time stamp from the payload, or null: only a positive, finite number of milliseconds is one. */
function agentTs(v: Payload): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
}

/** A text of the payload, escaped, or the dash that stands for its absence. */
function orDash(v: Payload): string {
  return typeof v === 'string' && v !== '' ? esc(v) : '–';
}

/**
 * The time since a moment, as the live spans print it, in the units the page's durations are
 * written in: 42 s, 12 min 05 s, then 1 h 02 min, then 2 d 3 h. Not a clock reading: "12:05"
 * beside a start time reads as a time of day, which a count in units cannot. The abbreviations
 * are the ones the German page writes as well, so the text needs no translation and cannot
 * drift from one. A moment slightly in the future — two clocks a second apart — reads 0 s
 * rather than a negative time.
 */
function sinceText(ms: number): string {
  if (!Number.isFinite(ms)) return '–';
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (x: number): string => (x < 10 ? '0' : '') + x;
  if (s < 60) return s + ' s';
  const m = Math.floor(s / 60);
  if (m < 60) return m + ' min ' + two(s % 60) + ' s';
  const h = Math.floor(m / 60);
  if (h < 24) return h + ' h ' + two(m % 60) + ' min';
  return Math.floor(h / 24) + ' d ' + (h % 24) + ' h';
}

/**
 * A span the page's one timer keeps current (see tickLive): the time since the stamp, written
 * now and rewritten every second without a render. The only figure on the page this script
 * computes rather than reads — a clock between two pushes is the one thing a push cannot carry.
 */
function liveSince(ts: number): string {
  return '<span data-live="since" data-ts="' + esc(ts) + '">' + esc(sinceText(Date.now() - ts)) + '</span>';
}

/**
 * A clock time of the view model's — `startClock`, `lastClock` (1.6 N9): "14:20", or "2026-09-01
 * 14:20" on another day — or null. The page formats no time of its own.
 */
function agentClock(v: Payload): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

/**
 * 1.6 N9: a ticking part of a row for the eye, and for a screen reader the same fact as words
 * that stand still — "running for 12 min 05 s" is "since 14:20" to the ear, which a clock
 * rewritten every second would otherwise interrupt, or be read out of date. Without the view
 * model's clock time there are no such words, and the ticking part stays readable.
 */
function spokenTwin(eye: string, words: string | null): string {
  return words === null ? eye : '<span aria-hidden="true">' + eye + '</span><span class="sr">' + words + '</span>';
}

/**
 * How long a running agent has been silent, in whole minutes (1.6 N5): "4 min", then "1 h 05 min".
 * Minutes only — the silence is stated from three minutes on, and its seconds would tick past
 * without saying more.
 */
function silentText(ms: number): string {
  if (!Number.isFinite(ms)) return '–';
  const m = Math.max(0, Math.floor(ms / 60000));
  if (m < 60) return m + ' min';
  return Math.floor(m / 60) + ' h ' + (m % 60 < 10 ? '0' : '') + (m % 60) + ' min';
}

/**
 * 1.6 N5: the silence of a running agent — " · silent for 4 min" after the row's figures — from its
 * last activity on, written for every node the view model says may be silent (`silence`) and shown
 * by the page's clock only once AGENT_SILENT_MS have passed since it: until then it is there,
 * hidden, and the timer (tickLive) shows it the second it is due, with no push. The separator is
 * inside it, so a hidden one leaves no dot behind. No colour: the figures' own tone. It is a part
 * of the figures' line (`ag-fp`) of its own. For a screen reader (1.6 N9) the ticking minutes are
 * "silent since 14:21", from the view model's `lastClock`, and shown and hidden with them.
 */
function liveSilent(ts: number | null, clock: string | null): string {
  if (ts === null) return '';
  const ms = Date.now() - ts;
  const due = ms >= AGENT_SILENT_MS;
  const eye = '<span class="nobr">' + tr('silent for {0}', '<span class="ag-for">' + (due ? esc(silentText(ms)) : '') + '</span>')
    + '</span>';
  return '<span class="ag-fp ag-silent" data-live="silent" data-ts="' + esc(ts) + '"' + (due ? '' : ' hidden') + '>'
    + '<span aria-hidden="true"> · </span>'
    + spokenTwin(eye, clock === null ? null : tr('silent since {0}', esc(clock))) + '</span>';
}

/**
 * 1.6 O4: the agent hook's marker of a row — "waiting for approval", "waiting for input", in the view
 * model's words — as a part of the row's figures' line, or nothing. No colour and no glyph of its
 * own: a marker beside the state, in the figures' tone, never an alarm. It stands right after the
 * usage, so the fit takes the clock and the tally off the line before it (fitAgentFigures), and a
 * screen reader hears it with the figures (the item's description).
 */
function hookParts(n: Payload): string[] {
  const w = n && typeof n.hookWait === 'string' && n.hookWait !== '' ? n.hookWait : '';
  return w ? ['<span class="nobr ag-hook">' + esc(w) + '</span>'] : [];
}

/**
 * 1.7 D-A: the page's mark of a lower bound behind a figure — the ⚠ for the eye, titled with why
 * (`title`, already escaped) for the mouse and hidden from a screen reader, then the words
 * "lower bound" as text of the line at no size (`.ag-lbw`), read where they stand. 1.6 wrote the ⚠
 * as an image named by its aria-label, and Chrome sets a name taken from an attribute apart with a
 * space of its own: the item's description read "12.3K lower bound , since 11:59". Words in the
 * line — the technique 1.6 P10c chose for a part taken off a figures' line — read "12.3K lower
 * bound, since 11:59".
 */
function lbMark(title: string): string {
  return ' <span class="ag-lb" aria-hidden="true" title="' + title + '">⚠</span><span class="ag-lbw">' + tr('lower bound') + '</span>';
}

/**
 * 1.6 D10: the ⚠ of an output that is a lower bound, for the end of the row's usage figure — only
 * while ROW_LOWER_BOUND_MARK is on, and only with the view model's reason, which is its title: a
 * mark nobody can ask about says less than none. For a screen reader it is "lower bound" (lbMark).
 */
function lowerMark(n: Payload): string {
  if (!ROW_LOWER_BOUND_MARK || !n || n.lowerBound !== true) return '';
  const why = typeof n.lowerBoundText === 'string' && n.lowerBoundText !== '' ? n.lowerBoundText : '';
  if (!why) return '';
  return lbMark(esc(why));
}

/**
 * What the agents below a node came to (1.6 N1), as the view model wrote it — "427 started ·
 * 112 ✓ · 12 ✕ · 295 ↻ · ~8 ?" — for the eye. The tally is a part of its row's figures' line
 * (1.6 N6): each of its parts is a part of that line of its own (`ag-fp`), hidden from a screen
 * reader, which would read the glyphs as shapes. The same in words — `tallySpoken` — is the end of
 * the tree item's name (1.6 L1, see agentSpoken), which a screen reader announces on the item.
 * Nothing for a node without a tally: no count is not a count of none.
 *
 * 1.7 F4: each part wears the state it counts (`ag-tt-<tone>`), which the stylesheet colours as the
 * names are — done, failed, running, unknown; started, retried and stopped keep the figures' tone.
 * The parts are the view model's `tallyParts`, the words of `tallyText` part by part; parts that do
 * not spell `tallyText` exactly — a payload of another build — are not drawn, and the text is, in
 * the figures' tone: the page never draws a count the text does not say.
 */
function agentTally(n: Payload): string[] {
  const shown = typeof n.tallyText === 'string' && n.tallyText !== '' ? n.tallyText : '';
  if (!shown) return [];
  const parts = Array.isArray(n.tallyParts)
    && n.tallyParts.every((p: Payload) => !!p && typeof p === 'object' && typeof p.label === 'string' && p.label !== '')
    && n.tallyParts.map((p: Payload) => p.label).join(' · ') === shown ? n.tallyParts : null;
  if (parts === null) return shown.split(' · ').map((p: string) => '<span class="ag-t" aria-hidden="true">' + esc(p) + '</span>');
  return parts.map((p: Payload) => '<span class="ag-t' + (TALLY_TONES.indexOf(p.tone) >= 0 ? ' ag-tt-' + p.tone : '')
    + '" aria-hidden="true">' + esc(p.label) + '</span>');
}

/**
 * A tally in words (1.6 N1) — "427 started, 112 done, 12 failed, …" — for the name of its tree
 * item; the glyphs are read out rather than nothing when the view model sent no words.
 */
function agentTallyWords(n: Payload): string {
  const shown = typeof n.tallyText === 'string' && n.tallyText !== '' ? n.tallyText : '';
  if (!shown) return '';
  return typeof n.tallySpoken === 'string' && n.tallySpoken !== '' ? n.tallySpoken : shown;
}

/**
 * A session's figures: what its own transcript used, since its first line, and — as a figure
 * of its own, never added to it — what its agents of the last seven days used; its span from
 * the first line to the last, which says so in its title, ends its line after the tally
 * (sessionSpan, 1.6 P7b). Two figures of two different
 * spans side by side, each named, so neither reads as the other's part or as their sum. The
 * name comes first — "own 1.2M · agents 434.6K" — since a figure in front of "agents" reads as a
 * number of agents, and the tally beside it counts agents. A session without agents shows no
 * agents figure at all, rather than a dash that reads as one that was not counted.
 */
function sessionFigures(n: Payload): string[] {
  // 1.6 D10: a session's lower bound is its own transcript's, so the mark goes with its own figure.
  const out = [tr('own {0}', orDash(n.usage) + lowerMark(n))];
  if (typeof n.usageAgents === 'string' && n.usageAgents !== '') out.push(tr('agents {0}', orDash(n.usageAgents)));
  return out;
}

/** A session's span, the last figure of its row (1.6 P7b), titled with what it is. */
function sessionSpan(n: Payload): string {
  return '<span title="' + tr('span from the first to the last line') + '">' + orDash(n.duration) + '</span>';
}

/**
 * 1.6 N6: the second line of a row — its figures, in the dim tone, under its name: what it used
 * (a session: its own transcript's and, apart, its agents'), then — 1.6 O4 — the agent hook's
 * marker where the view model sends one (hookParts), then its duration or — while it runs —
 * the live clock since its start in the duration's place, then how long a running agent has been
 * silent (N5), then the tally of the agents below it (N1), where the row shows one. A session's and
 * a run's line puts its tally before its duration (1.6 P7b, the lead's call): what the agents
 * below it came to is what the row is there to say, the span or the duration the least of it, and
 * so the first to give way — and so does a run's collector's (1.6 P10c, the lead's call):
 * "– · 263 started · … · –", its trailing dash the first to go. Every part is an `ag-fp` of the
 * line, whole or not at all: the line
 * never wraps, and where a narrow sidebar has no room for the last parts, fitAgentFigures takes
 * them off the line whole and ends it on "…" — never a figure torn in two, never a third line (a
 * screen reader still gets every one). A lower bound's ⚠ is inside the usage part (D10). Nothing
 * of a launch nobody has read a line of, or of a collector's agents, was counted: dashes, and a
 * collector no clock at all (1.6, lead note).
 *
 * 1.6 L1: the line carries an `id` in the tree — its item's description (`aria-describedby`), so a
 * screen reader on the item gets its figures after its name: "12.3K lower bound, since 14:20".
 */
function agentFigLine(n: Payload, kind: string, state: string, tally: string[], id = ''): string {
  // 1.7 F2: the group of earlier sessions has no figure of its own — what their agents came to is
  // the whole line, or a dash when none of them has an agent (no count is not a count of none).
  if (kind === 'group') {
    return '<span class="ag-fig"' + (id ? ' id="' + esc(id) + '"' : '') + '>' + figParts(tally.length ? tally : ['–'], 0) + '</span>';
  }
  const start = kind === 'noreply' ? null : agentTs(n.startTs);
  const clock = state === 'running' && start !== null;
  const nobr = (f: string): string => '<span class="nobr">' + f + '</span>';
  // 1.6 O4: the agent hook's marker right after the usage (hookParts).
  const head = (kind === 'session' ? sessionFigures(n) : [orDash(n.usage) + lowerMark(n)]).map(nobr).concat(hookParts(n));
  // In the duration's place, while it runs, the time since the start, ticking: the running glyph
  // beside the name says what it counts, and the line has no room to spare for "running for" at 260 px.
  const since = agentClock(n.startClock);
  const time = clock
    ? spokenTwin(nobr(liveSince(start as number)), since === null ? null : tr('since {0}', esc(since)))
    : nobr(kind === 'session' ? sessionSpan(n) : orDash(n.duration));
  const open = '<span class="ag-fig"' + (id ? ' id="' + esc(id) + '"' : '') + '>';
  if (kind === 'session' || kind === 'workflow' || kind === 'noreply') {
    return open + figParts(head, 0) + figParts(tally, head.length)
      + figParts([time], head.length + tally.length) + '</span>';
  }
  const silent = n.silence === true && kind === 'agent' ? liveSilent(agentTs(n.lastTs), agentClock(n.lastClock)) : '';
  return open + figParts(head.concat([time]), 0) + silent + figParts(tally, head.length + 1) + '</span>';
}

/**
 * Parts of a figures' line, each an `ag-fp` of its own with the separator in front of it — so a
 * part that fitAgentFigures takes off the line takes its dot with it — the first one of the
 * line without. `from` is how many parts stand before these on the line.
 */
function figParts(parts: string[], from: number): string {
  return parts.map((p: string, i: number) => '<span class="ag-fp">'
    + (from + i > 0 ? '<span aria-hidden="true"> · </span>' : '') + p + '</span>').join('');
}

/**
 * The "more" steps the reader took under an open node (1.6 D3), as the view state keeps them;
 * 0 for a node with none.
 */
function agentPagesOf(key: string): number {
  const list = vm && vm.ui && Array.isArray(vm.ui.agentsMore) ? vm.ui.agentsMore : [];
  for (const e of list) {
    if (e && typeof e === 'object' && e.key === key && typeof e.pages === 'number' && Number.isFinite(e.pages)) return e.pages;
  }
  return 0;
}

/** How many children of an open node the payload does not carry (1.6 D3); 0 when it carries them all. */
function agentRest(n: Payload): number {
  const v = n.childrenMore;
  return typeof v === 'number' && Number.isFinite(v) && v >= 1 ? Math.round(v) : 0;
}

/**
 * How many children a node has, for the `aria-setsize` of each of them (1.6 L1): the view model's
 * `childrenTotal` — the children in the forest, shown or not —, never fewer than the page carries
 * and the "more" line counts.
 */
function agentSetSize(n: Payload, shown: number): number {
  const t = n.childrenTotal;
  const total = typeof t === 'number' && Number.isInteger(t) && t >= 0 ? t : 0;
  return Math.max(total, shown + agentRest(n));
}

/**
 * The line after the last child of an open node that holds more children than the payload
 * carries (1.6 D3): "50 more · 377 not shown" — how many the next step shows, and how many are
 * not shown now — or "12 more" when the next step shows the rest. While a step can be taken it
 * asks the host for the next fifty; once the node took its last step, or when the page had no
 * room for any of its children at all (the payload's cap, where another step would only ask for
 * more), it is the count alone: "377 not shown". The numbers are the view model's and the paging
 * steps src/agentTree.ts's; nothing here decides which children those are.
 *
 * 1.6 L1: the line is an item of the tree like its siblings — a treeitem of the node's group, one
 * level below the node, the next place after its shown children — reached with the arrow keys,
 * and Enter or Space takes the step; for the mouse, the words are the target (`data-act`). It
 * names its node in `data-more`, which is how the focus finds it again after a push.
 */
function agentMoreRow(n: Payload, key: string, shown: number, level: number, size: number, rove: AgentRoving): string {
  const rest = agentRest(n);
  if (!rest || !key) return '';
  const step = Math.min(AGENT_PAGING.groupChildren, rest);
  const control = shown > 0 && agentPagesOf(key) < AGENT_PAGING.morePages;
  const words = !control ? tr('{0} not shown', esc(fullNum(rest)))
    : rest <= step ? tr('{0} more', esc(fullNum(step)))
      : tr('{0} more · {1} not shown', esc(fullNum(step)), esc(fullNum(rest)));
  const body = control
    ? '<span class="ag-more" data-act="agentMore" data-key="' + esc(key) + '">' + words + '</span>'
    : '<span class="ag-more">' + words + '</span>';
  return '<li role="treeitem" class="ag-k-more" data-more="' + esc(key) + '" tabindex="' + agentTab(rove, { key: key, more: true })
    + '" aria-level="' + level + '" aria-setsize="' + size + '" aria-posinset="' + (shown + 1) + '">'
    + '<div class="ag-line"><span class="ag-pad"></span>' + body + '</div></li>';
}

/**
 * One node and, once the reader opened it, what the view model sent of everything under it. The
 * tree starts closed: only the sessions are drawn, and each says what the agents below it came
 * to. A leaf has no toggle and keeps its place in the column with an empty slot. A closed node's
 * children are not in the payload at all (1.6 D3): whether it has any is the node's own say
 * (`hasChildren`), which open nodes are open is the reader's, kept with the view state, and the
 * next push brings the children the moment a node is opened — at most fifty at a time, and a
 * line after them says how many more there are.
 *
 * 1.6 N6: every row is two lines — its glyph and its name ("Explore · opus-5 · 94f3", the short id
 * dimmed; a session's project after it), then its figures under the name (see agentFigLine). Both
 * lines keep to one line whatever the width: a name too long for it gives way where it is worth
 * least — an agent's model, a session's project, a session's or a run's short id (1.6 P7b, see
 * agentLabel) — and says itself whole in its title.
 *
 * 1.6 L1: the tree is a tree to the keyboard as well (WAI-ARIA's tree pattern). The item — the
 * `<li role="treeitem">` — is what takes the focus, one item at a time (`tabindex` 0 on the
 * current one, see agentTab, −1 on every other), and the keys are the tree's (agentTreeKeys).
 * Its level, its place among its siblings and how many they are — the view model's
 * `childrenTotal`, the ones the payload does not carry counted — are its `aria-level`,
 * `aria-posinset` and `aria-setsize`; `aria-expanded` on a node with children, `aria-selected` on
 * every node. Its name is words (agentSpoken), its figures its description. The toggle and the
 * row inside it are the mouse's targets, no controls of their own: the toggle hidden from a screen
 * reader — the item says whether it is open —, the row the part a click selects by, which
 * `data-pressed` marks while the details stand under it.
 *
 * 1.7 F2: the group of earlier sessions (`kind: 'group'`, the last root) is drawn like a node with
 * children and differs in four things: its row toggles it (`agentToggle`, a click and Enter alike),
 * its glyph column is kept empty (`ag-none`), its second line is its sessions' tally alone, and its
 * item carries no `aria-selected` and no description — no details ever stand under it.
 */
function agentNode(n: Payload, expanded: string[], selected: string | null, panel: AgentPanel | null,
  depth: number, pos: number, size: number, rove: AgentRoving): string {
  if (!n || typeof n !== 'object') return '';
  const key = typeof n.key === 'string' ? n.key : '';
  const kids = (depth < AGENT_MAX_DEPTH && Array.isArray(n.children) ? n.children : [])
    .filter((c: Payload) => !!c && typeof c === 'object');
  const parent = n.hasChildren === true || kids.length > 0;
  const open = key !== '' && expanded.indexOf(key) >= 0;
  const on = key !== '' && key === selected;
  const kind = AGENT_KINDS.indexOf(n.kind) >= 0 ? String(n.kind) : 'agent';
  // 1.7 F2: the group of earlier sessions is a container — no details stand under it, whatever a
  // payload says.
  const group = kind === 'group';
  // 1.6 N2: the details open inside this entry when they belong under this row — once a page.
  const here = !group && panelHere(panel, 'tree', key);
  const state = agentState(n.state);
  // 1.6 D7: an attempt the workflow journal superseded — dimmed, its own state kept.
  const superseded = n.superseded === true;
  // Before the children: the current item is the first one in document order that is it.
  const tab = agentTab(rove, { key: key, more: false });
  const fold = parent
    ? '<span class="ag-fold" data-act="agentToggle" data-key="' + esc(key) + '" aria-hidden="true"></span>'
    : '<span class="ag-pad"></span>';
  // The tally of the agents below the node (1.6 N1) ends the figures' line. A session's and a
  // run's stand whether the node is open or not: what failed, was retried or is still unknown
  // among 400 agents is not something to count off the rows. An agent's stands only while its
  // children are on screen with their own glyphs: closed, or open with none of them sent. The
  // tally is the view model's, taken on the whole tree, so it counts the children the page does
  // not carry as well.
  const tally = kind === 'agent' && parent && open && kids.length ? [] : agentTally(n);
  // 1.7 F2: the group's figures' line is its tally, which its name already says in words — it
  // describes the item by nothing more, so it is no description of it.
  const fid = group ? '' : agentFigId(key);
  // 1.7 F2: the group's row opens and closes it, as its toggle does — it has nothing to select —,
  // and its glyph column is kept with nothing in it (`ag-none`), so its name starts where the
  // sessions' names start.
  // 1.7 F4: the name in the colour of its state — an agent, a launch, a run, a collector; never a
  // session, the group, a stop or a superseded attempt (agentColour).
  const row = '<span class="ag-row' + agentColour(kind, state, superseded) + '" data-act="' + (group ? 'agentToggle' : 'agentSelect')
    + '" data-key="' + esc(key) + '" data-pressed="' + here + '">'
    + (group ? '<span class="ag-st ag-none" aria-hidden="true"></span>' : agentGlyph(state, n.derived, superseded))
    + '<span class="ag-text">' + agentLabel(n, kind) + agentFigLine(n, kind, state, tally, fid) + '</span></span>';
  // The panel after the row's line and before the children, so the node's own details stand
  // between it and what is below it; it takes the tree's whole width, however deep the node.
  // Its Copy ID button is a stop of the Tab key only while the item it belongs to is the current one.
  const details = here && panel ? agentDetails(panel.d, panel.node, depth, tab === '0') : '';
  const total = agentSetSize(n, kids.length);
  const below = parent && open
    ? kids.map((c: Payload, i: number) => agentNode(c, expanded, selected, panel, depth + 1, i + 1, total, rove)).join('')
      + agentMoreRow(n, key, kids.length, depth + 2, total, rove)
    : '';
  // 1.7 F2: the group is no thing with a state, and nothing to select: its name is its words and
  // what its sessions' agents came to — "Earlier sessions (5), 23 started, 20 done, 3 failed" —
  // and it carries no `aria-selected` (and, above, no description).
  const spoken = group ? agentGroupSpoken(n, tally.length > 0) : agentSpoken(n, state, superseded, tally.length > 0);
  return '<li role="treeitem" class="ag-k-' + esc(kind) + (superseded ? ' ag-sup' : '') + '" data-key="' + esc(key)
    + '" tabindex="' + tab + '" aria-level="' + (depth + 1) + '" aria-setsize="' + size + '" aria-posinset="' + pos + '"'
    + (parent ? ' aria-expanded="' + open + '"' : '') + (group ? '' : ' aria-selected="' + on + '"')
    + ' aria-label="' + spoken + '"'
    + (fid ? ' aria-describedby="' + esc(fid) + '"' : '') + '>'
    + '<div class="ag-line">' + fold + row + '</div>'
    + details
    + (below ? '<ul role="group">' + below + '</ul>' : '')
    + '</li>';
}

/**
 * 1.6 L1: a tree item's name for a screen reader — its node's whole name (`fullLabel`, the model's
 * whole id; a session's project after it, as its title has it), its state in words (N9: "running,
 * derived"; a superseded attempt says so) and, where its row shows a tally, the tally in words:
 * "Explore · claude-opus-5 · 94f3, running, derived", "Workflow run Tue 11:40 · cfe7718d, running,
 * derived, 8 started, 3 done, about 2 running". Escaped: it is an attribute.
 */
function agentSpoken(n: Payload, state: string, superseded: boolean, withTally: boolean): string {
  const full = typeof n.fullLabel === 'string' && n.fullLabel !== '' ? n.fullLabel
    : typeof n.label === 'string' && n.label !== '' ? n.label : '–';
  const sub = typeof n.sub === 'string' && n.sub !== '' ? ' · ' + n.sub : '';
  const said = agentStateSpoken(state, n.derived) + (superseded ? ', ' + tr('superseded by a later attempt') : '');
  const tally = withTally ? agentTallyWords(n) : '';
  return esc(full + sub) + ', ' + said + (tally ? ', ' + esc(tally) : '');
}

/**
 * 1.7 F2: the group of earlier sessions for a screen reader — its words ("Earlier sessions (5)")
 * and, where its row shows a tally, the tally in words; no state words, since it has no state.
 * Escaped: it is an attribute.
 */
function agentGroupSpoken(n: Payload, withTally: boolean): string {
  const full = typeof n.fullLabel === 'string' && n.fullLabel !== '' ? n.fullLabel
    : typeof n.label === 'string' && n.label !== '' ? n.label : '–';
  const tally = withTally ? agentTallyWords(n) : '';
  return esc(full) + (tally ? ', ' + esc(tally) : '');
}

/**
 * 1.6 L1: the id of a tree row's figures' line — its item's `aria-describedby` — made of the node's
 * key, which is one in the tree; none for a key that could not be one (empty, or with a space,
 * which would split the reference in two).
 */
function agentFigId(key: string): string {
  return key !== '' && !/\s/.test(key) ? 'agf-' + key : '';
}

/**
 * A row's first line after its glyph: the node's name as the view model wrote it (1.6 N6) —
 * "Explore · opus-5 · 94f3", "Session Tue 14:20 · 9d0eb37a", "Workflow run Tue 00:19 · cfe7718d" —
 * on one line, the whole name, the model id in full, its title. The last part of an agent's, a
 * session's and a run's name is its short id, in the dim tone (§7a Q11); a session's project
 * follows it, dim as well, while attribution names one. When the line has no room for all of it,
 * each part gives way in the order of what it is worth to the row (1.6 P7b, the lead's call), cut
 * with an ellipsis:
 *
 * - an agent: the model first, the dot in front of it with it — the type is what tells Explore
 *   from Plan from general-purpose, and the short id the agent from its siblings, so both stay
 *   whole; only a line too short for those two alone would cut the type. A launch likewise, its
 *   last word ("launched") whole as an agent's id is;
 * - a session and a run: a session's project first, then the short id, down to its ellipsis — so
 *   a run never loses the time it is named by. The prefix word and the time stay whole; only a
 *   line too short for both — a run of six days ago named by its date, in a 260 px sidebar — cuts
 *   the word, never the time.
 *
 * A run's collector (1.6 D4) is named in words — "263 agent(s) without a counted reply" — cut
 * like any name.
 */
function agentLabel(n: Payload, kind: string): string {
  const v = n.label;
  const parts = typeof v === 'string' && v !== '' ? v.split(' · ') : ['–'];
  const sub = typeof n.sub === 'string' && n.sub !== '' ? n.sub : '';
  const full = typeof n.fullLabel === 'string' && n.fullLabel !== '' ? n.fullLabel : typeof v === 'string' ? v : '';
  const title = full ? full + (sub ? ' · ' + sub : '') : '';
  const part = (cls: string, html: string): string => '<span class="' + cls + '">' + html + '</span>';
  // The separators are parts of their own, which never give way, so a part cut short keeps its
  // dot and its space in front of the next one — but the model's, which goes with it.
  const dot = '<span class="ag-dot"> · </span>';
  // 1.13 fix pass 2 (Review L C-F1): the model's and the project's dot go with them, inside their
  // part, and the identifier after it stands in a span of its own (`ag-lid`) — the part's text is the
  // same, " · opus-4-6"; a left-to-right page lays it out as before (the span no box of its own
  // there, `display: contents`: its text is its part's). A right-to-left page lays that span out
  // left to right, cut at its own end (src/dashboard.ts, the `[dir="rtl"]` identifier rules):
  // "opus-…", never "…-6".
  const lid = (html: string): string => ' · <span class="ag-lid">' + html + '</span>';
  let body: string;
  if ((kind === 'agent' || kind === 'pending') && parts.length >= 2) {
    const model = parts.slice(1, -1).join(' · ');
    body = part('ag-np ag-type', orDash(parts[0]))
      + (model ? part('ag-np ag-model', lid(orDash(model))) : '') + dot
      + (kind === 'agent' ? part('ag-sid', orDash(parts[parts.length - 1])) : part('ag-np ag-end', orDash(parts[parts.length - 1])));
  } else if ((kind === 'session' || kind === 'workflow') && parts.length >= 2) {
    const id = parts.pop() as string;
    const name = parts.join(' · ');
    const at = nameStart(name, agentClock(n.startClock));
    // Without a start the page can tell from its name, the name before the id is one part, and
    // gives way last, as the prefix word does.
    body = (at === null ? part('ag-np ag-pre', orDash(name)) : part('ag-np ag-pre', esc(at[0])) + part('ag-np ag-when', esc(at[1])))
      + dot + part('ag-sid ag-give', orDash(id));
  } else {
    body = part('ag-np', orDash(parts.join(' · ')));
  }
  return '<span class="ag-label"' + (title ? ' title="' + esc(title) + '"' : '') + '>' + body
    // The project's dot goes with it: it gives way first, and whole.
    + (sub ? '<span class="ag-proj">' + lid(esc(sub)) + '</span>' : '')
    + '</span>';
}

/**
 * 1.6 P7b: a session's or a run's name before its short id — "Session Tue 14:20" — as its prefix
 * word and the time it is named by, the space in front of the time with it: ["Session",
 * " Tue 14:20"]. The page formats no time of its own (N9): it finds the time the view model named
 * the node by from the node's own clock time, `startClock` — "14:20", or "2026-09-01 14:20" on
 * another day, the same clock reading of the same start — whose clock the name ends on, after the
 * weekday or the date that is the word in front of it. Null when the name does not end so (no
 * start, or a view model of another build): the name is then one part.
 */
function nameStart(name: string, clock: string | null): [string, string] | null {
  if (clock === null) return null;
  const time = clock.replace(/^\d{4}-\d{2}-\d{2} /, '');
  if (time === '' || name.length <= time.length + 1 || name.slice(-(time.length + 1)) !== ' ' + time) return null;
  const head = name.slice(0, name.length - time.length - 1);
  const cut = head.lastIndexOf(' ');
  if (cut <= 0) return null;
  return [head.slice(0, cut), head.slice(cut) + ' ' + time];
}

/**
 * 1.6 N2: where the selected node's details are drawn, and whether they already are. The panel
 * stands under one row of the node — its tree row or its row in the running list — and only
 * under one: `drawn` is set by the first entry that takes it.
 */
interface AgentPanel { key: string; at: AgentPlace; d: Payload; node: Payload; drawn: boolean }

/** The lists a node's row can stand in: the tree, the running list, the 7-day block's largest agents (1.6 L3). */
type AgentPlace = 'tree' | 'now' | 'week';

/** Whether the panel belongs under this row of `where`, and if so takes it: true once a page. */
function panelHere(panel: AgentPanel | null, where: AgentPlace, key: string): boolean {
  if (!panel || panel.drawn || panel.at !== where || key === '' || key !== panel.key) return false;
  panel.drawn = true;
  return true;
}

/**
 * Where the details of the last render stand — the node and the list of the row they are
 * under — or null when none is drawn. A click on that very row closes them; a click on any other
 * row, the same node's other row included, opens them under that one (see act()). Escape closes
 * them from anywhere in the section and puts the focus back on that row.
 */
let agentPanelAt: { key: string; from: AgentPlace } | null = null;

/**
 * 1.6 L1: an item of the tree as the keyboard knows it — a node, by its key, or the "more" line
 * under the node of that key.
 */
interface AgentItemRef { key: string; more: boolean }

/**
 * The item the keyboard was last on in the tree, then the items above it, the nearest first —
 * kept across renders, so the tree's one stop of the Tab key stays where the reader left it, and
 * the focus finds its way back after a push, to the item or, when that one is gone, to the nearest
 * one above it that is still drawn. Empty until the tree first had the focus.
 */
let agentFocusPath: AgentItemRef[] = [];

/** Whether the focus is on the tree while its section is rewritten under it; only during that render. */
let agentFocusInTree = false;

/** The current item of one render — the one whose `tabindex` is 0 — and whether it was written yet. */
interface AgentRoving { current: AgentItemRef | null; taken: boolean }

/**
 * The `tabindex` of the next item written: 0 for the current one, −1 for every other (roving
 * `tabindex`). Without a current item the first one written — the first session, or (1.7 F2) the
 * group of earlier sessions when no session is active — is it. One
 * item a render, whatever the payload holds.
 */
function agentTab(rove: AgentRoving, ref: AgentItemRef): string {
  if (rove.taken) return '-1';
  if (rove.current !== null && (rove.current.key !== ref.key || rove.current.more !== ref.more)) return '-1';
  rove.taken = true;
  return '0';
}

/**
 * The item that is the tree's stop of the Tab key in this render (1.6 L1): the one the keyboard was
 * last on while it is drawn, else the nearest one above it that is — while the focus is in the
 * tree, else the first item; with the focus elsewhere the selected node when its row is drawn,
 * else the first item (null) — the first session, or (1.7 F2) the group of earlier sessions when no
 * session is active.
 */
function agentCurrent(roots: Payload[], expanded: string[], selected: string | null): AgentItemRef | null {
  for (const p of agentFocusPath) {
    if (p.more ? agentMoreShown(roots, expanded, p.key, 0) : agentShown(roots, expanded, p.key, 0)) return p;
  }
  if (!agentFocusInTree && selected !== null && agentShown(roots, expanded, selected, 0)) return { key: selected, more: false };
  return null;
}

/**
 * Whether the "more" line under the node of `key` is drawn: the node is drawn, open, has children
 * and holds more of them than the payload carries — the rule agentNode and agentMoreRow draw it by.
 */
function agentMoreShown(list: Payload, expanded: string[], key: string, depth: number): boolean {
  if (!Array.isArray(list)) return false;
  return list.some((n: Payload) => {
    if (!n || typeof n !== 'object' || typeof n.key !== 'string' || n.key === '' || expanded.indexOf(n.key) < 0) return false;
    const kids = depth < AGENT_MAX_DEPTH && Array.isArray(n.children) ? n.children : [];
    if (n.key === key && agentRest(n) > 0 && (n.hasChildren === true || kids.some((c: Payload) => !!c && typeof c === 'object'))) return true;
    return depth < AGENT_MAX_DEPTH && agentMoreShown(n.children, expanded, key, depth + 1);
  });
}

/**
 * Whether the row of `key` is drawn in the tree: the node is in the payload and every node above
 * it is open — the rule agentNode draws by, bounded the same way.
 */
function agentShown(list: Payload, expanded: string[], key: string, depth: number): boolean {
  if (!Array.isArray(list)) return false;
  return list.some((n: Payload) => !!n && typeof n === 'object' && typeof n.key === 'string' && n.key !== ''
    && (n.key === key || (depth < AGENT_MAX_DEPTH && expanded.indexOf(n.key) >= 0
      && agentShown(n.children, expanded, key, depth + 1))));
}

/**
 * One row of the running list: the running glyph and the node's name on its first line, as the
 * tree row writes them (1.6 N6), its figures on the second — its usage, how long it has been
 * running (the live clock) and, from three minutes on, how long it has been silent — and under
 * them, a line of its own, where it sits. The row sends the message a tree row sends, so it opens
 * the same details; unlike a tree row it is a button of its own (1.6 L1: the running list stays a
 * list of buttons, each a stop of the Tab key, ahead of the tree); `data-list` tells it apart from
 * that tree row, which may be on the page as well. A pending launch reads as the
 * hint it is, as in the tree. A run's collector (1.6 D4) is one row for all of its agents without
 * a counted reply, and says how many of them run in the clock's place: it has no start of its own
 * to run a clock from (lead note on P5b).
 */
function agentNowRow(it: Payload, panel: AgentPanel | null): string {
  const key = typeof it.key === 'string' ? it.key : '';
  // 1.6 N2: the row is pressed while the details stand under it, and they stand in its item.
  const on = panelHere(panel, 'now', key);
  const kind = it.kind === 'pending' || it.kind === 'noreply' ? String(it.kind) : 'agent';
  const start = kind === 'noreply' ? null : agentTs(it.startTs);
  // 1.6 D10: marked as the tree's row is, while the page marks rows at all.
  // 1.6 O4: the agent hook's marker right after the usage, as on the tree row.
  const head = ['<span class="nobr">' + orDash(it.usage) + lowerMark(it) + '</span>'].concat(hookParts(it));
  if (start !== null) {
    const eye = '<span class="nobr">' + tr('running for {0}', liveSince(start)) + '</span>';
    const since = agentClock(it.startClock);
    head.push(spokenTwin(eye, since === null ? null : tr('since {0}', esc(since))));
  }
  const members = typeof it.running === 'number' && Number.isInteger(it.running) && it.running >= 1 ? it.running : 0;
  if (kind === 'noreply' && members > 0) {
    head.push('<span class="nobr">' + (members === 1 ? tr('~1 of them running') : tr('~{0} of them running', esc(fullNum(members))))
      + '</span>');
  }
  // 1.6 N5: and how long it has been silent, as on its tree row.
  const silent = it.silence === true && kind === 'agent' ? liveSilent(agentTs(it.lastTs), agentClock(it.lastClock)) : '';
  // Each part keeps together while it fits a line and breaks inside only when it cannot.
  const where: string[] = typeof it.context === 'string' && it.context !== ''
    ? it.context.split(' · ').map((p: string) => orDash(p)) : [];
  if (it.waiting === true) where.push(tr('waits for a child agent'));
  // 1.7 F4: every entry runs, and its name says so in the running colour as its tree row's does.
  return '<li class="ag-k-' + kind + '"><button class="ag-row' + agentColour(kind, 'running', false) + '" data-act="agentSelect" data-key="' + esc(key)
    + '" data-list="now" aria-pressed="' + on + '">' + agentGlyph('running', true)
    + '<span class="ag-text">' + agentLabel({ label: it.label, fullLabel: it.fullLabel, sub: null }, kind)
    + '<span class="ag-fig">' + figParts(head, 0) + silent + '</span>'
    + (where.length ? '<span class="meta ag-ctx">' + where.map(w => '<span>' + w + '</span>').join(' · ') + '</span>' : '')
    + '</span></button>' + (on && panel ? agentDetails(panel.d, panel.node, null) : '') + '</li>';
}

/**
 * The running list, the first block of the section: every agent and launch that runs now,
 * wherever the tree has it — a closed branch, a session the tree does not list — so nobody has
 * to open the tree to find one. Longest-running first, as the view model ordered them, and
 * what it left out counted under them. With nothing running it is one quiet line and no
 * heading. A payload without the list — an older build's — says nothing about what runs, not
 * that nothing does. 1.6 L3: the first line — the heading or the quiet line — ends on the
 * disclosure of the 7-day block (agentsWeekToggle). The heading counts the running agents (1.6 §2.3): the view model's
 * `running`, which a run's collector adds its running members to (D4) — the number the sessions'
 * tallies give —, where it is one; the rows otherwise.
 */
function agentsNow(a: Payload, panel: AgentPanel | null): string {
  if (!Array.isArray(a.runningNow)) return '';
  const items = agentNowItems(a);
  const n = a.runningMore;
  const more = typeof n === 'number' && Number.isFinite(n) && n >= 1 ? Math.round(n) : 0;
  // 1.6 L3: the first line — the heading, or the one line that says nothing runs — carries the
  // disclosure of the 7-day block at its end.
  const toggle = agentsWeekToggle(a);
  if (!items.length && !more) return '<div class="ag-now"><p class="meta">' + tr('No agent is running.') + '</p>' + toggle + '</div>';
  const r = a.running;
  const count = typeof r === 'number' && Number.isInteger(r) && r >= items.length + more ? r : items.length + more;
  return '<div class="ag-now"><div class="name" role="heading" aria-level="3">'
    + tr('Running now ({0})', count) + '</div>' + toggle
    + (items.length ? '<ul>' + items.map((it: Payload) => agentNowRow(it, panel)).join('') + '</ul>' : '')
    + (more ? '<p class="meta">' + tr('and {0} more', more) + '</p>' : '')
    + '</div>';
}

/**
 * 1.6 L3: whether the 7-day block is open — the reader's say, kept with the view state — and
 * whether the view model built it for this push: the block is drawn only when both are so.
 */
function agentsWeekOpen(): boolean {
  return !!vm && !!vm.ui && vm.ui.agentsWeekOpen === true;
}

function agentsWeekShown(a: Payload): boolean {
  return agentsWeekOpen() && !!a && !!a.week && typeof a.week === 'object';
}

/**
 * 1.6 L3 (§7a Q12): the disclosure of the 7-day block, at the end of the running block's first
 * line — a button that says whether the block is open (`aria-expanded`) and, while it is drawn,
 * which block it opens (`aria-controls`). It asks the host to open or close it, which keeps the
 * state with the rest of the view state; the twisty is drawn by the stylesheet.
 */
function agentsWeekToggle(a: Payload): string {
  const open = agentsWeekOpen();
  return '<button class="ag-wkbtn" data-act="agentsWeek" aria-expanded="' + open + '"'
    + (agentsWeekShown(a) ? ' aria-controls="ag-week"' : '') + '>' + tr('Last 7 days') + '</button>';
}

/** The largest agents the 7-day block draws: the payload's, each an object — none while the block is not drawn. */
function agentWeekItems(a: Payload): Payload[] {
  if (!agentsWeekShown(a) || !Array.isArray(a.week.top)) return [];
  return a.week.top.filter((x: Payload) => !!x && typeof x === 'object' && typeof x.key === 'string' && x.key !== '');
}

/**
 * 1.6 L3: a cost of the 7-day block as the view model wrote it — `~$4.20`, or `–` — with the
 * ` ⚠` behind a sum that holds only some of its agents turned into the page's mark of a lower
 * bound: titled with why, "lower bound" to a screen reader (1.7 D-A: lbMark).
 */
function weekCost(v: Payload): string {
  if (typeof v !== 'string' || v === '') return '–';
  if (!/ ⚠$/.test(v)) return esc(v);
  return esc(v.slice(0, -2)) + lbMark(tr('not every agent has a price: the sum is a lower bound'));
}

/**
 * 1.6 L3: one of the largest agents of the 7 days, as a row of the running list is drawn: its
 * glyph and its name on the first line, its figures on the second — its usage, its share of the
 * block's total and, with costs shown, its cost — and where it sits on a line of its own. It
 * selects its node as a tree row does, and says it stands in this list (`data-list`), so the
 * details open under it; they are drawn in its item, under the row.
 */
function agentWeekRow(it: Payload, panel: AgentPanel | null): string {
  const key = typeof it.key === 'string' ? it.key : '';
  const on = panelHere(panel, 'week', key);
  const nobr = (f: string): string => '<span class="nobr">' + f + '</span>';
  const figs = [orDash(it.usage), orDash(it.share)].concat(typeof it.cost === 'string' ? [weekCost(it.cost)] : []).map(nobr);
  const where: string[] = typeof it.context === 'string' && it.context !== ''
    ? it.context.split(' · ').map((p: string) => orDash(p)) : [];
  // 1.7 F4: the name in the colour of its state, as its tree row's — and, as there, none for an
  // attempt a later one superseded.
  const state = agentState(it.state);
  return '<li class="ag-k-agent"><button class="ag-row' + agentColour('agent', state, it.superseded === true) + '" data-act="agentSelect" data-key="' + esc(key)
    + '" data-list="week" aria-pressed="' + on + '">' + agentGlyph(state, it.derived)
    + '<span class="ag-text">' + agentLabel({ label: it.label, fullLabel: it.fullLabel, sub: null }, 'agent')
    + '<span class="ag-fig">' + figParts(figs, 0) + '</span>'
    + (where.length ? '<span class="meta ag-ctx">' + where.map(w => '<span>' + w + '</span>').join(' · ') + '</span>' : '')
    + '</span></button>' + (on && panel ? agentDetails(panel.d, panel.node, null) : '') + '</li>';
}

/**
 * 1.6 L3: a row's type and model as the view model wrote them — "workflow-subagent · opus-5" —
 * each part kept whole, so a narrow column breaks the name between the two and never inside a
 * model's id at its hyphens.
 */
function weekLabel(v: Payload): string {
  if (typeof v !== 'string' || v === '') return '–';
  return v.split(' · ').map((p: string) => '<span class="nobr">' + esc(p) + '</span>').join(' · ');
}

/** 1.6 L3: a row's type and model with the model's whole id, as its title — nothing when the payload names neither. */
function weekTitle(r: Payload): string {
  const whole = [r.type, r.model].filter((x: Payload) => typeof x === 'string' && x !== '').join(' · ');
  return whole ? ' title="' + esc(whole) + '"' : '';
}

/**
 * 1.6 L3: where the agent tokens of the last seven days went — after the running list, before the
 * tree, while the reader has it open. A table by type and model, the largest usage first, with how
 * many agents, their usage, its share of the whole and the median of one agent's, and — with costs
 * shown — what it would have cost through the API; a row for all of them together; a line for the
 * combinations the table leaves out; then the largest agents themselves, as rows that open their
 * details. Every figure is the view model's: the page counts, sums and sorts nothing. A narrow
 * sidebar stacks the table as it stacks every table of the page, each value with its column's name.
 */
function agentsWeek(a: Payload, panel: AgentPanel | null): string {
  if (!agentsWeekShown(a)) return '';
  const wk = a.week;
  const rows = (Array.isArray(wk.rows) ? wk.rows : []).filter((r: Payload) => !!r && typeof r === 'object');
  const top = agentWeekItems(a);
  let h = '<div class="ag-week" id="ag-week" role="region" aria-labelledby="ag-week-h">'
    + '<div class="name" id="ag-week-h" role="heading" aria-level="3">' + tr('Last 7 days · where the agent tokens went') + '</div>';
  if (!rows.length) return h + '<p class="empty">' + tr('No agent of the last 7 days has a counted request.') + '</p></div>';
  // The cost column only while the view model wrote a cost at all — `tokenPace.showCost` on.
  const cost = typeof wk.totalCost === 'string';
  const head = [tr('Type · model'), tr('Agents'), tr('Usage'), tr('Share'), tr('Median per agent')].concat(cost ? [tr('~Cost')] : []);
  const count = (v: Payload): string => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? esc(fullNum(v)) : '–');
  const cell = (i: number, html: string): string => '<td' + dh(head[i]) + '>' + html + '</td>';
  h += '<div class="scroll"><table class="ag-wkt"><thead><tr>' + head.map((x) => '<th>' + x + '</th>').join('')
    + '</tr></thead><tbody>'
    + rows.map((r: Payload) => '<tr>'
      + cell(0, '<span' + weekTitle(r) + '>' + weekLabel(r.label) + '</span>')
      + cell(1, count(r.agents)) + cell(2, orDash(r.usage)) + cell(3, orDash(r.share)) + cell(4, orDash(r.median))
      + (cost ? cell(5, weekCost(r.cost)) : '') + '</tr>').join('')
    // Every agent of the block, the combinations the table leaves out included. A share of the
    // whole and a median of one agent's are no figures of the whole: those two cells stay empty.
    + '<tr class="ag-wkall"><td>' + tr('All agents') + '</td>' + cell(1, count(wk.agents)) + cell(2, orDash(wk.total))
    + '<td></td><td></td>' + (cost ? cell(5, weekCost(wk.totalCost)) : '') + '</tr>'
    + '</tbody></table></div>';
  if (typeof wk.other === 'string' && wk.other !== '') h += '<p class="meta">' + esc(wk.other) + '</p>';
  if (top.length) {
    h += '<div class="name ag-wktop" role="heading" aria-level="4">'
      + (top.length === 1 ? tr('The largest agent') : tr('The {0} largest agents', top.length)) + '</div>'
      + '<ul>' + top.map((it: Payload) => agentWeekRow(it, panel)).join('') + '</ul>';
  }
  return h + '</div>';
}

/** The items of the running list the page draws: the payload's, each an object. */
function agentNowItems(a: Payload): Payload[] {
  return Array.isArray(a.runningNow) ? a.runningNow.filter((x: Payload) => !!x && typeof x === 'object') : [];
}

/** Every node of the tree as it arrived, depth first, bounded like the renderer above. */
function agentNodes(roots: Payload[]): Payload[] {
  const out: Payload[] = [];
  const walk = (list: Payload, depth: number): void => {
    if (!Array.isArray(list) || depth > AGENT_MAX_DEPTH) return;
    for (const n of list) {
      if (!n || typeof n !== 'object') continue;
      out.push(n);
      walk(n.children, depth + 1);
    }
  };
  walk(roots, 0);
  return out;
}

/**
 * The details of the selected node, in the words the view model wrote. The state row carries
 * the sentence the state was derived with. The one figure added here is how long ago the node
 * last changed — from the node the details belong to — and it ticks: the row the view model
 * marks `live` keeps its time and gets the clock in place of its note, which is the same age
 * written once at build time (the markdown view keeps that note); a model without such a row
 * gets one of its own. How a row is laid out is the row's own `kind`, never a guess from its
 * label, its words or the first character of its note: a figure (the default) sits beside its
 * label, its note after a space; a sentence takes the whole width under it, its note set off
 * by " · ", as the state sentence does. The row marked `copy` carries the Copy ID button,
 * which asks the host to copy the id of the node whose details are open — the value that row
 * shows, and nothing the page could choose.
 *
 * Whether the state was recorded, and when the node last changed, come from the node's row
 * where the payload has one — so the panel and the row cannot disagree — and otherwise from the
 * details themselves: a row of the running list says neither, and a recorded outcome is never
 * guessed to be an estimate for want of one.
 *
 * 1.6 N2: the panel is drawn inside the entry of the row it belongs to, under that row. In the
 * tree `depth` is the node's level, which the panel steps back out of (`data-ind`, see
 * applyStyles), so it takes the tree's whole width however deep the node sits; under a row of the
 * running list it is null.
 *
 * 1.6 L1: in the tree the panel belongs to its item, and its Copy ID button is reached with Tab
 * from that item — only while it is the tree's current item (`reach`); otherwise the button is
 * out of the Tab order, and the tree stays one stop of it.
 *
 * 1.6 L2: under the state, the view model's one-line overview of the node (`overview`) — what an
 * agent used, how long it ran, how many requests and tool calls — across the whole width, its
 * label a screen reader's alone; and a row of kind `bar` (the token mix) is drawn across that width
 * too: its parts as one bar, each part's width its share — set through the CSSOM like every bar of
 * the page (`data-w`, see applyStyles), never an inline style —, its title the part's words, and
 * under the bar the same words, which is what a screen reader reads: the bar itself is hidden from
 * it. A bar without a part this page can draw is its words alone.
 */
function agentDetails(d: Payload, node: Payload, depth: number | null, reach = true): string {
  const derived = node && typeof node.derived === 'boolean' ? node.derived : d.derived;
  const lastTs = (node ? agentTs(node.lastTs) : null) || agentTs(d.lastTs);
  // Unbreakable, like the figures of a row: the clock's text is rewritten every second, and a
  // narrow value column would otherwise tear "40 s" across two lines.
  const ago = lastTs === null ? '' : '<span class="nobr">' + tr('{0} ago', liveSince(lastTs)) + '</span>';
  // 1.6 N9: beside the row's own time ("11:59"), the ticking age is for the eye alone — the time
  // is the words a screen reader gets, and they stand still.
  const agoBeside = ago ? '<span aria-hidden="true">' + ago + '</span>' : '';
  const lastLabel = tr('Last activity');
  let placed = !ago;
  let copied = false;
  let rows = '';
  for (const r of Array.isArray(d.rows) ? d.rows : []) {
    if (!r || typeof r !== 'object') continue;
    const live = !placed && r.live === 'ago';
    if (live) placed = true;
    const bar = r.kind === 'bar';
    const wide = r.kind === 'sentence' || bar ? ' class="ag-wide"' : '';
    const hasNote = typeof r.note === 'string' && r.note !== '';
    const note = hasNote ? '<span class="meta">' + esc(r.note) + '</span>' : '';
    // One button per panel, on the first row that asks for it.
    const copy = r.copy === true && !copied
      ? ' <button class="ag-copy" data-act="cmd" data-id="tokenPace.copyAgentId"' + (reach ? '' : ' tabindex="-1"') + '>'
        + tr('Copy ID') + '</button>' : '';
    if (copy) copied = true;
    // An id has no space to break at, and a launch's tool_use id is wider than the value column
    // of a narrow sidebar: it may break anywhere rather than run out of the panel. A sentence breaks
    // between its words, never between a figure and its unit (1.6 P13b: Claude Code's run record,
    // "… · 15 min 40 s · …").
    const value = copy ? '<span class="ag-id">' + orDash(r.value) + '</span>' : bar ? agentMix(r)
      : r.kind === 'sentence' ? keepFigures(orDash(r.value)) : orDash(r.value);
    rows += '<dt' + wide + '>' + orDash(r.label) + '</dt><dd' + wide + '>' + value
      + (live ? ' · ' + agoBeside : note ? (wide ? ' · ' : ' ') + note : '')
      + copy + '</dd>';
  }
  const own = placed ? '' : '<dt>' + lastLabel + '</dt><dd>' + ago + '</dd>';
  const ind = typeof depth === 'number' && depth > 0 ? ' data-ind="' + Math.min(depth, AGENT_MAX_DEPTH) + '"' : '';
  const overview = typeof d.overview === 'string' && d.overview !== ''
    ? '<dt class="sr">' + tr('Summary') + '</dt><dd class="ag-wide ag-overview">' + agentClauses(d.overview) + '</dd>' : '';
  return '<div class="ag-details"' + ind + ' role="region" aria-label="' + tr('Details') + '">'
    + '<div class="name">' + orDash(d.title) + '</div><dl>'
    + '<dt class="ag-wide">' + tr('State') + '</dt><dd class="ag-wide">'
    + agentGlyph(agentState(d.state), derived)
    + ' ' + orDash(d.stateText) + '</dd>' + overview + own + rows + '</dl></div>';
}

/**
 * 1.6 L2: a line of the view model's clauses joined by " · " — the overview, the token mix's words —
 * with each clause kept whole, so a narrow panel breaks the line between two clauses and never
 * between a figure and its unit ("60 %", "29 min"). The words stay the view model's, character for
 * character.
 */
/**
 * 1.6 P13b: every figure of an escaped text kept on one line with its unit — "40 s", "15 min",
 * "13.5K", "76 %" — the text itself unchanged. A sentence row of the details breaks between its
 * words, and a narrow panel would otherwise tear a duration's "40" from its "s".
 */
function keepFigures(html: string): string {
  return html.replace(/\d[\d.,]*(?:\u00a0|\u202f| )?(?:K|M|G|ms|min|s|h|d|%)(?![A-Za-z])/g, (f) => '<span class="nobr">' + f + '</span>');
}

function agentClauses(text: Payload): string {
  return String(text).split(' · ').map((c: string) => '<span class="nobr">' + esc(c) + '</span>').join(' · ');
}

/** 1.6 L2: the colour of each part of an agent's token mix — the Tokens section's own for the same kind. */
const MIX_CLASS: Record<string, string> = { fresh: 'c1', cacheWrite: 'c2', cacheRead: 'c4', output: 'c5' };

/**
 * 1.6 L2: a bar row of the details — the token mix. Its parts in their order, each as wide as its
 * share (a finite number from 0 to 1; anything else is not drawn), then the row's words. The bar is
 * the eye's; the words say the same to everyone.
 */
function agentMix(r: Payload): string {
  const parts = (Array.isArray(r.parts) ? r.parts : []).filter((p: Payload) => p && typeof p === 'object'
    && typeof p.share === 'number' && isFinite(p.share) && p.share > 0 && p.share <= 1 && word(MIX_CLASS, p.part));
  const words = typeof r.value === 'string' && r.value !== '' ? agentClauses(r.value) : '–';
  if (!parts.length) return words;
  return '<span class="ag-mix" aria-hidden="true">' + parts.map((p: Payload) => '<i class="cs ' + word(MIX_CLASS, p.part)
    + '" data-w="' + (p.share * 100).toFixed(2) + '" title="' + esc(p.label) + '"></i>').join('') + '</span>'
    + '<span class="ag-mixtext">' + words + '</span>';
}

/**
 * The running list, the tree, what it had to leave out, and the details of the selected node
 * under its row. Which nodes are open and which one is selected is the view state's (vm.ui), the
 * details are what the view model built for that selection (vm.agents.selected); both travel
 * in the same push, so a pressed row and the panel under it cannot disagree. Selecting opens
 * nothing, and the view model sends details only while the node's row is on the page — in the
 * tree or in the running list; a node inside a closed branch has none until the branch is opened
 * again (1.6 D3). No chip of the filter bar applies: the section is the last seven days whatever
 * the range says.
 *
 * 1.6 N2: the panel opens under the row that was clicked — `ui.agentSelectedIn` — when the page
 * has both of the node's rows, and under the one it has otherwise: a running agent's row in the
 * list is gone once it ends, its tree row once a node above it is closed. Only that row is
 * pressed. Details for a node with no row on the page at all are drawn nowhere.
 *
 * 1.6 L3: between the running list and the tree, while the reader has it open, the 7-day block
 * (agentsWeek) — whose largest agents are a third place a node's details can open under.
 */
function sAgents(): string {
  agentPanelAt = null;
  const a = vm.agents;
  const roots: Payload[] = a && Array.isArray(a.roots) ? a.roots : [];
  const note = a && typeof a.note === 'string' && a.note ? esc(a.note) : '';
  if (!roots.length) {
    return '<p class="empty">' + (note || tr('No Claude Code session in the last 7 days.')) + '</p>';
  }
  const ui = vm.ui || {};
  const expanded = Array.isArray(ui.agentsExpanded)
    ? ui.agentsExpanded.filter((k: Payload) => typeof k === 'string') : [];
  // 2.1.3 R10-3: the node whose details are open is the selected one — the reader may have selected a launch (l:…) before
  // its transcript was read, and the host shows its record's details (a:…) under that row since 2.1.1 (A1b-3); the stored
  // key alone left that row aria-selected="false" and not the tree's Tab stop.
  const shown = a.selected && typeof a.selected === 'object' && typeof a.selected.key === 'string' && a.selected.key !== ''
    ? a.selected.key : null;
  const selected = shown !== null ? shown : typeof ui.agentSelected === 'string' ? ui.agentSelected : null;
  const panel = agentPanelOf(a, roots, expanded, ui.agentSelectedIn);
  // 1.6 L1: the tree's one stop of the Tab key. A current item the render does not reach after all
  // — a payload that is no tree the builder made — hands it to the first item.
  const items = roots.filter((n: Payload) => !!n && typeof n === 'object');
  const draw = (rove: AgentRoving): string => items
    .map((n: Payload, i: number) => agentNode(n, expanded, selected, panel, 0, i + 1, items.length, rove)).join('');
  const rove: AgentRoving = { current: agentCurrent(roots, expanded, selected), taken: false };
  let nodes = draw(rove);
  if (!rove.taken && rove.current !== null) {
    if (panel) panel.drawn = false;
    nodes = draw({ current: null, taken: false });
  }
  // The outer list is only the frame: its items belong to the tree itself, and the list under
  // a node is that node's group.
  let h = agentsNow(a, panel) + agentsWeek(a, panel)
    + '<div class="agtree" role="tree" aria-label="' + tr('Agents') + '"><ul role="none">' + nodes + '</ul></div>';
  if (panel && panel.drawn) agentPanelAt = { key: panel.key, from: panel.at };
  const omitted = Number(a.omittedRoots);
  if (omitted > 0) {
    h += '<p class="empty">' + tr('{0} older session(s) not shown.', esc(Math.round(omitted))) + '</p>';
  }
  if (note) h += '<p class="empty">' + note + '</p>';
  // 1.6 D10: no line about the lower bound under the tree any more. The details' Output note
  // says it with its numbers, and a row marks it itself while ROW_LOWER_BOUND_MARK is on.
  return h;
}

/**
 * 1.6 N2: under which row the selected node's details go, or null when there are none to draw.
 * The place the reader clicked (`where`, the view state's `agentSelectedIn`: the tree's unless it
 * says the running list's) while the page has that row; the node's other row when it has only that one; none when it has neither —
 * the view model only sends details for a node with a row on the page, but a payload is not
 * taken on trust, and a panel with no row to stand under has nowhere to go.
 */
function agentPanelOf(a: Payload, roots: Payload[], expanded: string[], where: Payload): AgentPanel | null {
  const d = a.selected;
  if (!d || typeof d !== 'object' || typeof d.key !== 'string' || d.key === '') return null;
  const key = d.key;
  const items = agentNowItems(a);
  const tops = agentWeekItems(a);
  const has: Record<AgentPlace, boolean> = {
    tree: agentShown(roots, expanded, key, 0),
    now: items.some((x: Payload) => x.key === key),
    week: tops.some((x: Payload) => x.key === key),
  };
  // The row the reader clicked first, then the node's other rows: the tree's, the running list's,
  // the 7-day block's (1.6 L3).
  const order: AgentPlace[] = where === 'now' ? ['now', 'tree', 'week'] : where === 'week' ? ['week', 'tree', 'now'] : ['tree', 'now', 'week'];
  const at = order.find((p) => has[p]) || null;
  if (at === null) return null;
  // The node the panel belongs to, for its clock and whether its state was recorded: its tree
  // node where the payload carries one, else its item of the running list or of the block.
  const node = agentNodes(roots).find((n: Payload) => n.key === key) || items.find((x: Payload) => x.key === key)
    || tops.find((x: Payload) => x.key === key) || null;
  return { key: key, at: at, d: d, node: node, drawn: false };
}

/**
 * The page's one timer. Every second it rewrites the text of the live spans — how long a
 * running node has been running, and the last activity in the details — from the clock, and
 * shows a running agent's silence the second it reaches AGENT_SILENT_MS (1.6 N5), with its
 * minutes; it does nothing else: no render, no message, no request. A page without such a span
 * costs two empty queries a second.
 */
function tickLive(): void {
  // 1.6 N6: a clock that grows a unit ("59 s" → "1 min 00 s"), and a silence that appears, may
  // no longer leave room on its row's figures' line; the line is fitted again then, and only then.
  let grown = false;
  document.querySelectorAll<HTMLElement>('[data-live="since"]').forEach(el => {
    const ts = Number(el.dataset.ts);
    if (!Number.isFinite(ts)) return;
    const next = sinceText(Date.now() - ts);
    if (typeof el.textContent === 'string' && el.textContent.length !== next.length) grown = true;
    setText(el, next);
  });
  document.querySelectorAll<HTMLElement>('[data-live="silent"]').forEach(el => {
    const ts = Number(el.dataset.ts);
    if (!Number.isFinite(ts)) return;
    const ms = Date.now() - ts;
    const due = ms >= AGENT_SILENT_MS;
    if (el.hidden === due) grown = true;
    el.hidden = !due;
    const min = typeof el.querySelector === 'function' ? el.querySelector('.ag-for') : null;
    if (min && due) {
      const next = silentText(ms);
      if (typeof min.textContent === 'string' && min.textContent.length !== next.length) grown = true;
      setText(min, next);
    }
  });
  // 1.8 L-4: a clock in the open details panel that grows a unit may give the panel a line more;
  // the guide lines' gap follows its new bottom.
  if (grown) { fitAgentFigures(); fitGuides(); }
}

let liveTimer: number | null = null;

/** Starts the timer above, once — with the first payload, which is what gives it anything to tick. */
function startLive(): void {
  if (liveTimer === null) liveTimer = window.setInterval(tickLive, 1000);
}

// -- 1.10 A2: the Prompts section -------------------------------------------
//
// The reader's own list of prompts (vm.prompts, built by the host from prompts.json and the shipped
// words). Every entry is two native buttons: the entry itself — a single click opens its fields after
// PROMPT_CLICK_DELAY_MS, a double-click sends it, Enter or Space opens the fields at once, Ctrl+Enter
// (⌘+Enter on a Mac) sends it — and its send button. What is sent is never the page's: the page posts
// the entry's id and nothing else, and the host types the text it reads for that id (§0a.2). The open
// fields are the page's own state (`promptDraft`, never UiState, never posted); they survive every push,
// a fragment of the section and a whole render alike, and the focus and the selection go back where they
// were. No roving focus (§7a Q27): two stops of the Tab key per entry.

/** §3 A2 rule 3: a single click opens the entry's fields after this — unless a second click came first. */
const PROMPT_CLICK_DELAY_MS = 300;
/**
 * §3 A2 rule 3: a double-click whose first click already opened the fields (an operating system whose
 * double-click time is longer than PROMPT_CLICK_DELAY_MS) still sends — this long after they opened.
 */
const PROMPT_DBLCLICK_GRACE_MS = 800;
/** How long the page's own sentence (an entry deleted in another window) stands in the flash line — the host's flash time. */
const PROMPT_NOTE_MS = 10000;

/** Which of the two fields. */
type PromptField = 'prTitle' | 'prText';

/**
 * §3 A2 rules 5–9: the open fields — the entry (`id`, null for a new one), both values as the reader left
 * them, the words they opened with, the field the focus was in and its selection, when and how they opened
 * (the grace rule reads both), and the delete question. `saved`: a save was posted with these words (and the
 * list's ids then, for a new entry); the fields close when a push shows the entry with them. `waiting`: the
 * push that answers it is still to come, so the same words are not posted twice (Review 2 F2) — false once a
 * push has reached the fields and left them open, and from the start when a refusal is on the flash line: a
 * save refused again with the same reason changes nothing the host pushes (it never pushes a fragment it
 * pushed already), so no push would ever end the wait. `deleting`: a delete was posted, so the push without
 * the entry closes them without a word. `error`: the page's own check's reason, in the error line.
 */
interface PromptDraft {
  id: string | null;
  title: string;
  text: string;
  from: { title: string; text: string };
  field: PromptField;
  selStart: number;
  selEnd: number;
  openedAt: number;
  openedBy: 'click' | 'key' | 'new';
  confirming: boolean;
  saved: { title: string; text: string; known: string[]; waiting: boolean } | null;
  deleting: boolean;
  error: string;
}
let promptDraft: PromptDraft | null = null;
/** The single click's timer, for the entry it would open. */
let promptTimer: { id: string; handle: number } | null = null;
/** The clicks of one double-click, on one entry: whether it has sent — a triple click or its dblclick sends nothing more. */
let promptSeries: { id: string; sent: boolean } | null = null;
/** The page's own sentence in the flash line, while it stands. */
let promptNote: { text: string; handle: number } | null = null;
/** Where the focus goes after the next draw of the section — the page moved it (opened, closed, asked). */
let promptFocusNext: { act: string; id: string } | { field: true } | null = null;
/** The section's body is being written: a focusout from a field it removes is no reader leaving the fields. */
let promptWriting = false;
/** A pointer is pressed: a draw of the section waits for its click (the element under it must stay the one pressed). */
let promptPointer = false;
/** A draw of the section waits for the pointer to come up — a push, or the fields closing. */
let promptDeferred = false;
/** The single click's timer ran out while a pointer was pressed: the fields open after its click, unless that click sent. */
let promptOpenAfter: string | null = null;
/** The ids the section last drew, in order — where the focus goes after an entry is deleted. */
let promptShown: string[] = [];
/** Whether the last whole render put the focus back into the open fields (the words push then takes it nowhere else). */
let promptRefocused = false;

/** §3 A2 rule 1: "⌘+Enter" where the page runs on a Mac, "Ctrl+Enter" elsewhere. */
function promptMac(): boolean {
  return typeof navigator !== 'undefined' && !!navigator && /Mac/.test(String(navigator.userAgent || ''));
}

/**
 * §3 A1 rule 3, the page's half (src/prompts.ts `oneLine` is the host's): every line break and tab one
 * space, every other control character gone, trimmed. The host cleans again before it stores anything.
 */
function promptClean(raw: unknown): string {
  return String(raw === null || raw === undefined ? '' : raw)
    .replace(/\r\n|[\r\n\u2028\u2029\t]/g, ' ')
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
    .trim();
}

/** §3 A1 rule 3: why the page does not post a save — the host's reasons, in its order — or '' when it may. */
function promptProblem(title: string, text: string): string {
  // 2.1.1 audit A5-3: text — the message line is written with setText.
  if (title === '') return plain(tr('The title is empty.'));
  if (text === '') return plain(tr('The text is empty.'));
  if (text.charAt(0) === '!') return plain(tr('A prompt that starts with an exclamation mark would run a shell command in Claude Code.'));
  return '';
}

/** The entries the view model holds, each with a string id. */
function promptItems(): Payload[] {
  const p = vm ? vm.prompts : null;
  return p && Array.isArray(p.items) ? p.items.filter((x: Payload) => !!x && typeof x.id === 'string') : [];
}

/** The limits the fields keep (the view model's; the host's constants). */
function promptLimits(): { title: number; text: number; max: number } {
  const l = vm && vm.prompts && vm.prompts.limits ? vm.prompts.limits : {};
  const n = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : d);
  return { title: n(l.title, 80), text: n(l.text, 2000), max: n(l.max, 50) };
}

/** The line under the target line: the page's own sentence while it stands, else the host's flash. */
function promptFlashText(): string {
  if (promptNote) return promptNote.text;
  const f = vm && vm.prompts ? vm.prompts.flash : null;
  return f && typeof f.text === 'string' ? f.text : '';
}

/** Whether the list cannot be changed (a file that cannot be read, or a newer build's) — the box says why. */
function promptReadOnly(): boolean {
  const p = vm ? vm.prompts : null;
  return !!p && typeof p.readOnly === 'string' && p.readOnly !== '';
}

function sPrompts(): string {
  const p = vm.prompts;
  if (!p || typeof p !== 'object') return '';
  const items = promptItems();
  const ro = promptReadOnly();
  const target = p.target && typeof p.target.text === 'string' ? p.target.text : '';
  // The level is a class, never the only carrier: the words of the line say it (§3 A2 rule 1).
  const level = p.target && (p.target.level === 'ready' || p.target.level === 'asks') ? p.target.level : 'no';
  let h = '<p class="meta pr-intro">' + esc(p.intro) + '</p>'
    + '<p class="meta pr-target pr-' + level + '">' + esc(target) + '</p>';
  if (ro) h += '<div class="box pr-ro">' + esc(p.readOnly) + '</div>';
  // Always there, empty without a flash: a live region has to exist before what it announces.
  h += '<p class="meta pr-flash" role="status" aria-live="polite">' + esc(promptFlashText()) + '</p>';
  h += '<ul class="pr-list" aria-label="' + tr('Prompts') + '">';
  for (let i = 0; i < items.length; i++) h += promptRow(items[i], i, items.length, target, ro);
  if (promptDraft && promptDraft.id === null) h += '<li class="pr editing" data-id="">' + promptFields(promptDraft, null, 0, 0) + '</li>';
  h += '</ul>';
  const lim = promptLimits();
  const add = p.canAdd === true && !ro;
  h += '<div class="wrap pr-foot"><button data-act="promptNew"'
    + (add ? '' : ' aria-disabled="true"' + (ro ? '' : ' title="' + tr('At most {0} prompts.', lim.max) + '"'))
    + '>' + tr('New prompt') + '</button>'
    + (!ro && typeof p.restorable === 'number' && p.restorable > 0
      ? '<button data-act="cmd" data-id="tokenPace.restoreDefaultPrompts">' + tr('Restore default prompts') + '</button>' : '')
    + '</div>';
  // The entry's description names the keys; one span for every entry, out of sight.
  h += '<span class="sr" id="pr-help">'
    + (promptMac() ? tr('Enter edits it, ⌘+Enter sends it.') : tr('Enter edits it, Ctrl+Enter sends it.')) + '</span>';
  return h;
}

/**
 * §3 A2 rule 2: one entry — the entry's button (named by its title, described by its text and the keys)
 * and its send button (named "Send “title”", titled with the target line) — or its open fields.
 */
function promptRow(it: Payload, i: number, n: number, target: string, ro: boolean): string {
  const id = String(it.id);
  if (promptDraft && promptDraft.id === id && !ro) return '<li class="pr editing" data-id="' + esc(id) + '">' + promptFields(promptDraft, it, i, n) + '</li>';
  const title = String(it.title === undefined || it.title === null ? '' : it.title);
  const text = String(it.text === undefined || it.text === null ? '' : it.text);
  return '<li class="pr" data-id="' + esc(id) + '">'
    + '<button class="pr-main" data-act="promptEdit" data-id="' + esc(id) + '" aria-labelledby="pr-n-' + esc(id) + '"'
    + ' aria-describedby="pr-t-' + esc(id) + ' pr-help" title="' + esc(text) + '">'
    + '<span class="pr-title" id="pr-n-' + esc(id) + '">' + esc(title) + '</span>'
    + '<span class="pr-text meta' + (it.command === true ? ' pr-cmd' : '') + '" id="pr-t-' + esc(id) + '">' + esc(text) + '</span></button>'
    + '<button class="pr-send" data-act="promptSend" data-id="' + esc(id) + '" aria-label="' + tr('Send “{0}”', esc(title)) + '"'
    + ' title="' + esc(target) + '">'
    + '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M4 2l10 6-10 6z" fill="currentColor"/></svg></button></li>';
}

/**
 * §3 A2 rules 5–7: the open fields of an entry (or of a new one) — a named group of two labelled fields,
 * the counter, the error line and the bar, or the delete question in the bar's place. The values are not in
 * the markup: promptFill sets them through the fields' properties once they are in the document.
 */
function promptFields(d: PromptDraft, it: Payload | null, i: number, n: number): string {
  const id = d.id === null ? '' : esc(d.id);
  const title = it ? esc(it.title) : '';
  const lim = promptLimits();
  const off = (yes: boolean): string => (yes ? ' aria-disabled="true"' : '');
  let bar: string;
  if (d.confirming && it) {
    const q = tr('Delete “{0}”?', title);
    bar = '<div class="pr-ask" role="group" aria-label="' + q + '"><span>' + q + '</span>'
      + '<button data-act="promptDeleteYes" data-id="' + id + '">' + tr('Delete') + '</button>'
      + '<button data-act="promptDeleteNo" data-id="' + id + '">' + tr('Keep') + '</button></div>';
  } else {
    bar = '<div class="pr-bar">'
      + '<button data-act="promptSave" data-id="' + id + '">' + tr('Save') + '</button>'
      + '<button data-act="promptCancel" data-id="' + id + '">' + tr('Cancel') + '</button>'
      + (d.id === null ? ''
        : '<button data-act="promptUp" data-id="' + id + '"' + off(i <= 0) + '>' + tr('Move up') + '</button>'
          + '<button data-act="promptDown" data-id="' + id + '"' + off(i >= n - 1) + '>' + tr('Move down') + '</button>'
          + '<button data-act="promptDelete" data-id="' + id + '">' + tr('Delete') + '</button>')
      + '</div>';
  }
  return '<div class="pr-edit" role="group" aria-label="' + (d.id === null ? tr('New prompt') : tr('Edit “{0}”', title)) + '" tabindex="-1">'
    + '<label>' + tr('Title') + ' <input type="text" data-role="prTitle" maxlength="' + lim.title + '"'
    + (d.id === null ? ' placeholder="' + tr('New prompt') + '"' : '') + '></label>'
    + '<label>' + tr('Text') + ' <textarea data-role="prText" maxlength="' + lim.text + '" rows="3" aria-describedby="pr-count"></textarea></label>'
    + '<span class="meta pr-count" id="pr-count">' + esc(promptCount(d.text.length)) + '</span>'
    + '<p class="meta pr-err" role="alert"></p>'
    + bar + '</div>';
}

/** The counter under the text field: "104 / 2000 characters" — as text (2.1.1 audit A5-3: setText writes it on input). */
function promptCount(len: number): string {
  return plain(tr('{0} / {1} characters', len, promptLimits().text));
}

/** The field of the open fields, or null. */
function promptInput(scope: ParentNode | null, field: PromptField): HTMLInputElement | null {
  return scope && typeof scope.querySelector === 'function' ? scope.querySelector<HTMLInputElement>('[data-role="' + field + '"]') : null;
}

/** The section's body on the page, or null while it is not drawn. */
function promptBody(): Element | null {
  return document.querySelector('[data-body="prompts"]');
}

/** Whether the focus is inside the open fields. */
function promptFocusInside(): boolean {
  const a = document.activeElement as Payload;
  return !!(a && typeof a.closest === 'function' && a.closest('.pr-edit'));
}

/** The draft's values and the focused field's selection, read off the fields before they are written again. */
function promptRead(d: PromptDraft, scope: ParentNode | null): void {
  const t = promptInput(scope, 'prTitle'), x = promptInput(scope, 'prText');
  if (t && typeof t.value === 'string') d.title = t.value;
  if (x && typeof x.value === 'string') d.text = x.value;
  const a = document.activeElement as Payload;
  if (a && (a === t || a === x)) {
    d.field = a === t ? 'prTitle' : 'prText';
    if (typeof a.selectionStart === 'number') d.selStart = a.selectionStart;
    if (typeof a.selectionEnd === 'number') d.selEnd = a.selectionEnd;
  }
}

/** What the section keeps across a draw of its body: the live line, and where the focus was. */
interface PromptKeep { flash: Element | null; field: boolean; control: { act: string; id: string } | null }

/** Before the body is written: the flash line's node, and the focus — in a field, or on a control. */
function promptKeep(body: Element | null): PromptKeep {
  const keep: PromptKeep = { flash: null, field: false, control: null };
  if (!body || typeof body.querySelector !== 'function') return keep;
  keep.flash = body.querySelector('.pr-flash');
  if (promptDraft) promptRead(promptDraft, body);
  const a = document.activeElement as Payload;
  if (!a || typeof body.contains !== 'function' || !body.contains(a)) return keep;
  if (a.dataset && (a.dataset.role === 'prTitle' || a.dataset.role === 'prText')) keep.field = true;
  else if (a.dataset && typeof a.dataset.act === 'string') keep.control = { act: a.dataset.act, id: a.dataset.id || '' };
  return keep;
}

/**
 * After the body was written: the same live node for the flash line — a region that announces the new text
 * once, not a new one each push —, the draft's values through the fields' properties, and the focus back —
 * where the page moved it, else into the field with its selection, else on the control that does the same.
 */
function promptAfter(body: Element | null, keep: PromptKeep): void {
  promptShown = promptItems().map((x: Payload) => String(x.id));
  if (!body || typeof body.querySelector !== 'function') { promptFocusNext = null; return; }
  const fresh = body.querySelector('.pr-flash');
  const text = promptFlashText();
  if (keep.flash && fresh && fresh !== keep.flash && fresh.parentNode) {
    fresh.parentNode.replaceChild(keep.flash, fresh);
    // 1.14 Review 1 F1: the kept node holds its words as the glue pass drew them (a no-break space after a label's
    // colon — hu "terminál: 1 / 2", pl and ro "promptów: 50", "prompturi: 50"), so the raw text never equalled it and
    // every push during the flash rewrote the live region, which a screen reader may announce again. The same words in
    // either form rewrite nothing; setText glues the way the pass does.
    const have = keep.flash.textContent;
    if (have !== text && have !== glueLabelText(text)) setText(keep.flash, text);
  }
  const d = promptDraft;
  if (d) {
    const t = promptInput(body, 'prTitle'), x = promptInput(body, 'prText');
    if (t) t.value = d.title;
    if (x) x.value = d.text;
    const err = body.querySelector('.pr-err');
    if (err) setText(err, d.error);
  }
  const next = promptFocusNext;
  promptFocusNext = null;
  if (next && 'field' in next) { promptFocusField(body); return; }
  if (next) { promptFocusControl(body, next.act, next.id); return; }
  if (keep.field && d) { promptFocusField(body); return; }
  if (keep.control) promptFocusControl(body, keep.control.act, keep.control.id);
}

/** The focus into the draft's field, its selection put back. */
function promptFocusField(body: Element): boolean {
  const d = promptDraft;
  const el = d ? promptInput(body, d.field) : null;
  if (!d || !el || typeof el.focus !== 'function') return false;
  el.focus();
  const len = typeof el.value === 'string' ? el.value.length : 0;
  if (typeof el.setSelectionRange === 'function') el.setSelectionRange(Math.min(d.selStart, len), Math.min(d.selEnd, len));
  return true;
}

/** The focus onto the control that does `act` to the entry `id` (`promptNew` names none). */
function promptFocusControl(body: Element, act: string, id: string): boolean {
  const all = body.querySelectorAll<HTMLElement>('[data-act]');
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (el.dataset.act === act && (el.dataset.id || '') === id) { el.focus(); return true; }
  }
  return false;
}

/** Draws the section again — now, or once the pressed pointer has made its click. */
function promptDraw(): void {
  if (promptPointer) { promptDeferred = true; return; }
  renderSection('prompts');
}

/** A draw after the focus has moved on: the element it moved to is found again by what it does (promptKeep). */
function promptDrawLater(): void {
  if (promptPointer) { promptDeferred = true; return; }
  window.setTimeout(() => { if (vm) renderSection('prompts'); }, 0);
}

/** The page's own sentence in the flash line (§3 A2 rule 9), for as long as the host's flash would stand. */
function promptSay(text: string): void {
  if (promptNote) window.clearTimeout(promptNote.handle);
  promptNote = { text: text, handle: window.setTimeout(() => {
    promptNote = null;
    const line = document.querySelector('[data-body="prompts"] .pr-flash');
    if (line) setText(line, promptFlashText());
  }, PROMPT_NOTE_MS) };
}

/** The single click's timer, stopped. */
function promptStopTimer(): void {
  if (promptTimer) window.clearTimeout(promptTimer.handle);
  promptTimer = null;
  promptOpenAfter = null;
}

/** §0a.2: a send names the entry — the host types what it reads for that id, never anything the page says. */
function promptPostSend(id: string): void {
  if (!id) return;
  post({ type: 'promptSend', id: id });
}

/** §3 A2 rule 3: a second click (or the dblclick) on an entry — one send per double-click, however many clicks. */
function promptSecondClick(id: string): void {
  promptStopTimer();
  if (!(promptSeries && promptSeries.id === id && promptSeries.sent)) promptPostSend(id);
  promptSeries = { id: id, sent: true };
}

/**
 * §3 A2 rule 3: a click on an entry. The first click of a pointer starts the timer; the second (or a third)
 * sends once. A click without a pointer (`detail` 0 — a screen reader's or a script's) opens the fields at
 * once: no second click can follow it.
 */
function promptEditClick(id: string, detail: number): void {
  if (detail >= 2) { promptSecondClick(id); return; }
  promptStopTimer();
  if (detail <= 0) { promptOpen(id, 'key'); return; }
  promptSeries = { id: id, sent: false };
  const handle = window.setTimeout(() => {
    promptTimer = null;
    // The second press of a slow double-click is down: its click decides (promptPointerUp).
    if (promptPointer) { promptOpenAfter = id; return; }
    promptOpen(id, 'click');
  }, PROMPT_CLICK_DELAY_MS);
  promptTimer = { id: id, handle: handle };
}

/** §3 A2 rules 3–5, 8: the fields of an entry (or empty ones for a new entry) — never while the list is read-only. */
function promptOpen(id: string | null, by: 'click' | 'key' | 'new'): void {
  const p = vm ? vm.prompts : null;
  if (!p || promptReadOnly()) return;
  if (id === null && p.canAdd !== true) return;
  const it = id === null ? null : promptItems().find((x: Payload) => x.id === id);
  if (id !== null && !it) return;
  const title = it ? String(it.title) : '';
  const text = it ? String(it.text) : '';
  promptDraft = {
    id: id, title: title, text: text, from: { title: title, text: text },
    // An entry's caret at the end of its text; a new one starts with its title.
    field: id === null ? 'prTitle' : 'prText', selStart: text.length, selEnd: text.length,
    openedAt: Date.now(), openedBy: by, confirming: false, saved: null, deleting: false, error: '',
  };
  promptFocusNext = { field: true };
  promptDraw();
}

/** The fields closed without a save; the focus on the entry's button (a new entry's: New prompt) when it was in them. */
function promptClose(focus: boolean, later = false): void {
  const d = promptDraft;
  if (!d) return;
  promptDraft = null;
  if (focus) promptFocusNext = d.id === null ? { act: 'promptNew', id: '' } : { act: 'promptEdit', id: d.id };
  if (later) promptDrawLater(); else promptDraw();
}

/** Whether the reader changed anything in the fields since they opened (the raw values, as typed). */
function promptChanged(d: PromptDraft): boolean {
  return d.title !== d.from.title || d.text !== d.from.text;
}

/** The grace rule's window: fields a click opened, less than PROMPT_DBLCLICK_GRACE_MS ago. */
function promptInGrace(d: PromptDraft): boolean {
  return d.openedBy === 'click' && Date.now() - d.openedAt < PROMPT_DBLCLICK_GRACE_MS;
}

/**
 * §3 A2 rule 5: a save — by Enter, the Save button or leaving the fields. Nothing changed: the fields just
 * close. The page's own check fails: they stay open, its reason in the error line. Otherwise one
 * `promptSave` with the cleaned words; the fields close when a push shows the entry with them, or stay open
 * with the flash's reason when the host refused.
 */
function promptCommit(how: 'enter' | 'leave' | 'button'): void {
  const d = promptDraft;
  if (!d) return;
  promptRead(d, promptBody());
  const title = promptClean(d.title), text = promptClean(d.text);
  const same = d.id === null ? title === '' && text === ''
    : title === promptClean(d.from.title) && text === promptClean(d.from.text);
  if (same) { promptClose(how !== 'leave', how === 'leave'); return; }
  // Posted already, and nothing changed since: the push that answers it is on its way.
  if (d.saved && d.saved.waiting && d.saved.title === title && d.saved.text === text) return;
  const problem = promptProblem(title, text);
  d.error = problem;
  const err = document.querySelector('[data-body="prompts"] .pr-err');
  if (err) setText(err, problem);
  if (problem) { d.saved = null; return; }
  const shown = vm && vm.prompts ? vm.prompts.flash : null;
  d.saved = { title: title, text: text, known: promptItems().map((x: Payload) => String(x.id)), waiting: !(shown && shown.ok === false) };
  post({ type: 'promptSave', id: d.id, title: title, text: text });
}

/** §3 A2 rule 7: Move up / Move down — the fields stay open on the moved entry, the focus on the pressed button. */
function promptMove(dir: 'up' | 'down'): void {
  const d = promptDraft;
  if (!d || d.id === null) return;
  const items = promptItems();
  const i = items.findIndex((x: Payload) => x.id === d.id);
  if (i < 0 || (dir === 'up' && i === 0) || (dir === 'down' && i === items.length - 1)) return;
  post({ type: 'promptMove', id: d.id, dir: dir });
}

/** §3 A2 rule 6: the delete question in the bar's place (the focus on Keep), or the bar again (the focus on Delete). */
function promptConfirm(on: boolean): void {
  const d = promptDraft;
  if (!d || d.id === null) return;
  promptRead(d, promptBody());
  d.confirming = on;
  promptFocusNext = { act: on ? 'promptDeleteNo' : 'promptDelete', id: d.id };
  promptDraw();
}

/**
 * §3 A2 rules 3–8: what a click on one of the section's controls does. True when it was one of them — an
 * `aria-disabled` control included, which does nothing (rules 7, 8, 10).
 */
function promptClick(el: HTMLElement, detail: number): boolean {
  const a = el.dataset.act || '';
  if (a.indexOf('prompt') !== 0) return false;
  const id = el.dataset.id || '';
  if (el.getAttribute('aria-disabled') === 'true') return true;
  const d = promptDraft;
  // The second press of a slow double-click that landed on the fields its first click opened: the dblclick that
  // follows it decides (the grace rule), not a button under the pointer.
  if (d && detail >= 2 && promptInGrace(d) && typeof el.closest === 'function' && el.closest('.pr-edit')) return true;
  switch (a) {
    case 'promptEdit': promptEditClick(id, detail); break;
    // The send button sends on its click — once: the second click of a double-click on it is not a second send.
    case 'promptSend': if (detail <= 1) promptPostSend(id); break;
    case 'promptSave': promptCommit('button'); break;
    case 'promptCancel': promptClose(true); break;
    case 'promptUp': promptMove('up'); break;
    case 'promptDown': promptMove('down'); break;
    case 'promptDelete': promptConfirm(true); break;
    case 'promptDeleteNo': promptConfirm(false); break;
    case 'promptDeleteYes':
      if (d && d.id !== null && !d.deleting) { d.deleting = true; post({ type: 'promptDelete', id: d.id }); }
      break;
    case 'promptNew': promptOpen(null, 'new'); break;
    default: return false;
  }
  return true;
}

/**
 * §3 A2 rules 5, 9: a push of the section, before it is drawn — the open fields close when the entry is gone
 * (in another window: the flash line says so; by our own Delete: without a word), when a push shows the saved
 * words, when the section went or the list turned read-only; they stay open when the host refused the save.
 */
function promptPush(): void {
  const d = promptDraft;
  if (!d) return;
  const inside = promptFocusInside();
  const p = vm ? vm.prompts : null;
  if (!p || promptReadOnly()) { promptDraft = null; return; }
  promptRead(d, promptBody());
  const items = promptItems();
  const done = (id: string): void => {
    promptDraft = null;
    if (inside) promptFocusNext = { act: 'promptEdit', id: id };
  };
  if (d.id !== null) {
    const at = items.findIndex((x: Payload) => x.id === d.id);
    if (at < 0) {
      promptDraft = null;
      if (!d.deleting) promptSay(plain(tr('This prompt was deleted in another window; your changes were not saved.')));
      if (inside) {
        // The entry that took its place, else the one above it, else New prompt.
        const was = promptShown.indexOf(d.id);
        const next = items[Math.min(Math.max(was, 0), items.length - 1)];
        promptFocusNext = next ? { act: 'promptEdit', id: String(next.id) } : { act: 'promptNew', id: '' };
      }
      return;
    }
    const it = items[at];
    if (d.saved && it.title === d.saved.title && it.text === d.saved.text) {
      if (promptClean(d.title) === d.saved.title && promptClean(d.text) === d.saved.text) { done(d.id); return; }
      // Typed on after the save: the entry holds the saved words now, the fields what the reader has since.
      d.from = { title: String(it.title), text: String(it.text) };
      d.saved = null;
    }
  } else if (d.saved) {
    const s = d.saved;
    const it = items.find((x: Payload) => s.known.indexOf(String(x.id)) < 0 && x.title === s.title && x.text === s.text);
    if (it && promptClean(d.title) === s.title && promptClean(d.text) === s.text) { done(String(it.id)); return; }
  }
  // Review 2 F2: a push that reached the fields and left them open — the host refused the save (its reason is the
  // flash, the same reason as before included), or it answered something else: the wait is over, and Enter, Save
  // or leaving the fields posts these words again. The words stay, so a push that shows them saved still closes
  // the fields.
  if (d.saved) d.saved.waiting = false;
}

/** The pointer came up: a draw that waited, and the fields a slow double-click's first click would have opened. */
function promptPointerUp(): void {
  promptPointer = false;
  const open = promptOpenAfter;
  if (!promptDeferred && open === null) return;
  window.setTimeout(() => {
    // After the click of this pointer: had it sent (the second click of a double-click), nothing opens.
    const id = promptOpenAfter;
    promptOpenAfter = null;
    if (id !== null && !(promptSeries && promptSeries.id === id && promptSeries.sent)) {
      promptDeferred = false;
      promptOpen(id, 'click');
      return;
    }
    if (promptDeferred) { promptDeferred = false; if (vm) renderSection('prompts'); }
  }, 0);
}

const RENDER = new Map<string, () => string>([
  ['provider', sProvider], ['notices', sNotices], ['controls', sControls], ['footer', sFooter], ['drill', sDrill],
  ['summary', sSummary], ['quota', sQuota], ['agents', sAgents], ['context', sContext], ['kpis', sKpis], ['tokens', sTokens],
  ['chart', sChart], ['models', sModels], ['heatmap', sHeatmap], ['hours', sHours], ['records', sRecords],
  ['tools', sTools], ['budget', sBudget],
  ['history', sHistory], ['projects', sProjects], ['sessions', sSessions], ['dataQuality', sDataQuality],
  ['prompts', sPrompts],
]);
/**
 * The renderer for a section key, or null. Chosen by comparing the key with each literal, not
 * by looking it up: a key from the payload never selects a function by name, so there is no
 * name it could pick that is not one of the sections above.
 */
function renderer(key: string): (() => string) | null {
  switch (key) {
    case 'provider': return sProvider;
    case 'notices': return sNotices;
    case 'controls': return sControls;
    case 'footer': return sFooter;
    case 'drill': return sDrill;
    case 'summary': return sSummary;
    case 'quota': return sQuota;
    case 'agents': return sAgents;
    case 'context': return sContext;
    case 'kpis': return sKpis;
    case 'tokens': return sTokens;
    case 'chart': return sChart;
    case 'models': return sModels;
    case 'heatmap': return sHeatmap;
    case 'hours': return sHours;
    case 'records': return sRecords;
    case 'tools': return sTools;
    case 'budget': return sBudget;
    case 'history': return sHistory;
    case 'projects': return sProjects;
    case 'sessions': return sSessions;
    case 'dataQuality': return sDataQuality;
    case 'prompts': return sPrompts;
    default: return null;
  }
}
/** A section's heading. A key this build does not know heads its section with itself. */
function titleOf(key: string): string {
  const titles: Record<string, string> = {
    // 2.1.1 audit A5-3: as text — sectionHtml escapes the title once.
    summary: plain(tr('Summary')), quota: plain(tr('Quota')), agents: plain(tr('Agents')), context: plain(tr('Context window')),
    kpis: plain(tr('Key figures')),
    tokens: plain(tr('Tokens')), chart: plain(tr('Chart')), models: plain(tr('Models')), heatmap: plain(tr('Activity')),
    hours: plain(tr('Time of day')), records: plain(tr('Records')), tools: plain(tr('Tools')), budget: plain(tr('Budgets')),
    history: plain(tr('Reset history')),
    projects: plain(tr('Projects')), sessions: plain(tr('Sessions')), dataQuality: plain(tr('Data quality')),
    prompts: plain(tr('Prompts')),
  };
  return word(titles, key) || key;
}

// Above everything, quota cards included: a preview banner or the first-run box qualifies
// every figure on the page, not only the statistics the filter bar governs.
function sNotices(): string {
  let h = '';
  if (vm.firstRun) {
    h += '<div class="box info" role="status">' + esc(vm.firstRun.text)
      + (vm.firstRun.scanning ? '' : '<br><button data-act="cmd" data-id="tokenPace.rescan">'
        + tr('Re-read token history') + '</button>') + '</div>';
  }
  if (vm.preview) {
    h += '<div class="box" role="status">' + tr('Preview data — not a reading.') + '</div>';
  }
  return h;
}

function sControls(): string {
  return controls();
}

// Sections the range and model chips do not filter: a provider's window is what it is
// whichever week is selected, the agent tree is the sessions of the last seven days, the
// context reading belongs to one live session, and the Tokens section is fixed periods — the
// running windows, today, the last 7 and 30 days, this week and month — of every model. 1.7 F1:
// the provider switch above the page reaches every one of them, these four included. 1.10 A (§3.0 a):
// the Prompts section — the reader's own list, which no range, model or provider filters.
const RANGE_FREE = ['quota', 'agents', 'context', 'tokens', 'prompts'];

/** 1.7 F1: the sections that are Claude Code's alone — the agent tree and the context window. */
const CLAUDE_ONLY_SECTIONS = ['agents', 'context'];

/**
 * 1.7 F1 (§7a Q7): whether a section is left out of the page — the Agents and Context sections
 * while the switch shows a provider without them, which the view model says with its reason
 * (`claudeOnly`, "Claude Code only — not shown while Codex is selected."). The page draws neither
 * the section nor the reason: no heading, no fold, no gear — the reader asked for less, not for a
 * placeholder. Its place in the order stays its own, so the switch back puts it where it was.
 */
function leftOut(key: string): boolean {
  return CLAUDE_ONLY_SECTIONS.indexOf(key) >= 0 && !!vm && typeof vm.claudeOnly === 'string' && vm.claudeOnly !== '';
}

function sFooter(): string {
  // The footnotes already carry the pricing sentence (and the one about configured rates);
  // the line below is only the fallback for a model that does not, never a second copy. What
  // marks that sentence is the as-of date it carries — the only footnote that does — because
  // the sentence itself is written in whatever language the view model was built in.
  const asOf = vm.pricing && vm.pricing.asOf ? esc(vm.pricing.asOf) : '';
  const priced = !asOf || vm.footnotes.some((f: Payload) => String(f).indexOf(asOf) >= 0);
  // 1.8: the rows read after the table's check (Claude Opus 5.5) are named with their own day.
  const later = vm.pricing && vm.pricing.later ? esc(vm.pricing.later) : '';
  const dated = later
    ? (vm.pricing.custom ? tr('Prices as of {0}; checked later: {1} · your configured rates.', days(asOf), days(later))
                         : tr('Prices as of {0}; checked later: {1}.', days(asOf), days(later)))
    : (vm.pricing.custom ? tr('Prices as of {0} · your configured rates.', days(asOf))
                         : tr('Prices as of {0}.', days(asOf)));
  // 1.10 B5 rules 2 and 3: the notes' days kept whole, their numbers with their units.
  return '<ul>' + vm.footnotes.map((f: Payload) => '<li>' + glue(days(esc(f))) + '</li>').join('')
    + (priced ? '' : '<li>' + dated + '</li>')
    + '<li>' + tr('Generated {0}.', days(esc(vm.generatedAt))) + '</li></ul>';
}

/** Folded away by the reader, as the view model remembers it. */
function collapsed(key: string): boolean {
  const list = vm.ui && Array.isArray(vm.ui.collapsed) ? vm.ui.collapsed : [];
  return list.indexOf(key) >= 0;
}

/**
 * One section as the page draws it. A native <details>: the fold is the browser's, so it is
 * keyboard reachable and announced as expandable, and the body stays in the document either way
 * — a section update writes into it whether the reader has it open or not.
 */
function sectionHtml(key: string, render: () => string): string {
  // 2.1.3 R3-3: the summary is named by its heading — from its whole content Chrome read the gear's label into the fold's
  // name ("QUOTA Settings for this section"); the twisty is the stylesheet's, with an empty alternative.
  return '<section data-sec="' + esc(key) + '"><details' + (collapsed(key) ? '' : ' open') + '>'
    + '<summary data-act="section" data-key="' + esc(key) + '" aria-labelledby="sh-' + esc(key) + '"><h2 id="sh-' + esc(key) + '">'
    + esc(titleOf(key))
    + '</h2>' + gear(key) + '</summary>'
    + '<div data-body="' + esc(key) + '">' + bodyHtml(key, render) + '</div></details></section>';
}

/** A section's body: its renderer's markup, under the project filter's note (filterNote) when it draws anything at all. */
function bodyHtml(key: string, render: () => string): string {
  const inner = render();
  return inner ? filterNote(key) + inner : inner;
}

/**
 * 1.14 A5 rule 4 (§7a Q23): while a project chip is pressed, the first line of the body of each section the project filter
 * does not reach (`vm.projectFilterIgnoredBy` — the quota cards, the agents, the context, the tools, the budgets, the
 * history, the data quality, the prompts): one line in the dim tone saying so, in the body — a folded section shows it
 * when it is opened, a pushed fragment draws it anew. And §3 A4 rule 7: the Tokens section, which the range and the model
 * chips do not filter and which often stands above the bar, follows the project chips — its first line says that. Nothing
 * while no chip is pressed: a page without a project filter is the page it was.
 */
function filterNote(key: string): string {
  const ignored: unknown[] = vm && Array.isArray(vm.projectFilterIgnoredBy) ? vm.projectFilterIgnoredBy : [];
  if (!ignored.length) return '';
  if (ignored.indexOf(key) >= 0) return '<p class="meta pnote">' + tr('All projects — the project filter does not apply to this section.') + '</p>';
  if (key === 'tokens') return '<p class="meta pnote-on">' + tr('The project filter applies to this section — the range and the models of the filter bar do not.') + '</p>';
  return '';
}

function renderAll(): void {
  markProvider();
  // 1.7 F1: the provider switch first — above the notices and the quota cards, because it governs
  // every figure below it; a preview banner or the first-run box follows directly under it.
  let h = '<div data-sec="provider" data-body="provider">' + sProvider() + '</div>';
  h += '<div data-sec="notices" data-body="notices">' + sNotices() + '</div>';
  // The filter bar sits where its effect starts: below the leading sections it does not
  // apply to, above the first one it does. With the default order that puts the quota cards
  // on top and the chips between them and the statistics.
  let controlsPlaced = false;
  const controlsBlock = '<div data-sec="controls" data-body="controls">' + sControls() + '</div>';
  for (const key of vm.sections) {
    const render = renderer(key);
    if (!render) continue;
    if (!controlsPlaced && RANGE_FREE.indexOf(key) < 0) { h += controlsBlock; controlsPlaced = true; }
    if (leftOut(key)) continue;
    h += sectionHtml(key, render);
  }
  if (!controlsPlaced) h += controlsBlock;
  h += '<div data-sec="drill" data-body="drill">' + sDrill() + '</div>';
  h += '<div class="foot" data-sec="footer" data-body="footer">' + sFooter() + '</div>';
  // 1.10 A2 rule 9: the open prompt fields survive a whole render too — their values, and the focus and the
  // selection when the focus was in them (a language switch, a layout change); the flash line keeps its node.
  const prompts = promptKeep(promptBody());
  // The page's one mount point, written by the provider's own HTML; without it there is
  // nothing to render into and the throw is the honest outcome.
  promptWriting = true;
  try {
    document.getElementById('root')!.innerHTML = h;
  } finally {
    promptWriting = false;
  }
  // 1.14 B5: a label with its figure, a word with its bracketed one, on one line — in every direction.
  glueLabels(document.getElementById('root'));
  // 1.13 A3 rule 3: the figures one left-to-right unit each in a right-to-left page — before anything is measured.
  isolateFigures(document.getElementById('root'));
  applyStyles();
  promptAfter(promptBody(), prompts);
  promptRefocused = prompts.field && promptFocusInside();
  // The whole page was just written, drill panel included, so the day on screen is the day
  // in hand. Without this every full render leaves the marker empty and the next section
  // update mistakes a plain refresh for a new day — and scrolls away under the reader.
  shownDrill = vm.drill ? vm.drill.day : null;
}

/**
 * Replaces one section's body and nothing else. The page's scroll position lives in the untouched part of the document,
 * which is the whole point. 2.1.1 audit A5-1, A5-2 (rewritten: it said the caret in the date inputs did too — they are in
 * the bar's body): what lives inside the body — the focus, the sideways offsets of its tables and heat strip, a date being
 * typed — is taken before the rewrite and put back on the nodes that replace it.
 */
function renderSection(key: string): void {
  // 2.0 §3 B12 rule 2: a switch arrives as fragments — the accent follows the model they carry.
  markProvider();
  const body = document.querySelector('[data-body="' + key + '"]');
  const render = renderer(key);
  // 1.7 F1: the Agents and Context sections go and come back with the provider switch, and the
  // host pushes both as the fragments they are (SECTION_FIELDS: `provider`, `claudeOnly`) — the
  // section is taken out of the page, or put back at its place, and nothing else is touched.
  if (render && CLAUDE_ONLY_SECTIONS.indexOf(key) >= 0 && placeSection(key, body, render)) return;
  // A section that is not on the page has no body to write into. Its fields are already in
  // `vm` (the message handler assigned them), so the next render draws it current; a change
  // of which sections are listed arrives as a whole-page push, never as a fragment. Rewriting
  // the whole page here instead reset every scroll position with each such push.
  if (!body || !render) return;
  // An explanation open inside this body, and the focus on its block, live in the nodes
  // about to be replaced; both are put back on the nodes that replace them.
  const keep = keepPop(body);
  // The spark hover's mark names an svg in this body, and the quota section is rebuilt every
  // few seconds while the prompt-cache countdown ticks. Dropped here, so nothing holds on to
  // a node that has just left the document.
  if (sparkMark && body.contains && body.contains(sparkMark.svg)) sparkMark = null;
  // The agents section is rewritten every few seconds while agents run. A keyboard user on a
  // row of the running list, or on an item of the tree, stays there; dropping the focus would
  // send them back to the top of the page with every push. 1.7 F1: the provider switch likewise —
  // the button just pressed keeps the focus across the push that answers it.
  // 1.14 A9: and the filter bar — a chip of the Projects or the Models row, a range chip or the bar's fold and clear
  // buttons pressed by the keyboard keep the focus across the push that answers them (a control that is gone takes it
  // nowhere, as everywhere).
  const focus = key === 'agents' || key === 'provider' || key === 'controls' ? keepFocus(body) : null;
  // 2.1.1 audit A5-2: every other section is rewritten by live data too (one reply of a running session pushes the Key
  // figures, Tokens, Chart, Models, Activity and Time of day), so a keyboard user on a sortable head, a chart column, the
  // metric picker or a chip stays there — the control found again by its element and what it names (keepAnyFocus) — and a
  // table scrolled sideways stays where the reader left it. The Prompts section keeps its own (promptKeep).
  const anyFocus = focus || key === 'prompts' ? null : keepAnyFocus(body);
  const scrolls = keepScroll(body);
  // 2.1.1 audit A5-1: a date the reader is typing into the bar's custom fields stays while the range it was typed over does.
  const dates = key === 'controls' ? keepDates(body) : null;
  // 1.10 A2 rule 9: the Prompts section keeps its open fields, the focus in them or on its controls, and its
  // live line's node (promptKeep, promptAfter).
  const prompts = key === 'prompts' ? promptKeep(body) : null;
  agentFocusInTree = !!(focus && focus.tree);
  // 2.1.3 F3 (review R3-1): the page's width before the rewrite — a scroll bar the new body brings or takes away moves
  // every section's, and then every fit runs (applyStylesIn).
  const width = pageWidth();
  promptWriting = true;
  try {
    body.innerHTML = bodyHtml(key, render);
  } finally {
    agentFocusInTree = false;
    promptWriting = false;
  }
  glueLabels(body);
  isolateFigures(body);
  restoreScroll(body, scrolls, '.heat');
  applyStylesIn(body, width);
  restoreScroll(body, scrolls, '.scroll');
  if (dates) restoreDates(body, dates);
  restorePop(keep);
  if (focus) restoreFocus(body, focus);
  if (anyFocus) restoreAnyFocus(body, anyFocus);
  if (prompts) promptAfter(body, prompts);
  // A day opened from the chart lands a whole page below it. Only on a new day, so a table
  // that merely refreshes cannot pull the page around under the reader.
  if (key === 'drill') {
    const day = vm.drill ? vm.drill.day : null;
    if (day && day !== shownDrill) {
      const sec = document.querySelector('[data-sec="drill"]');
      if (sec && sec.scrollIntoView) sec.scrollIntoView({ block: 'nearest' });
    }
    shownDrill = day;
  }
}

/**
 * 1.7 F1 (§7a Q7): puts a Claude Code–only section where the switch wants it, for a fragment of
 * it — true when that is all there was to do. While the view leaves it out, a section on the page
 * is taken out (its body with it) and one that is not stays away; while the view shows it, a
 * section the page has not drawn is drawn at its place — after the nearest section listed before
 * it that is on the page, else directly under the notices, which is where renderAll would have put
 * it —; one already on the page is a fragment like any other (false). A section `dashboard.sections`
 * does not list is never drawn here: that is a change of the layout, a whole-page push.
 */
function placeSection(key: string, body: Element | null, render: () => string): boolean {
  if (leftOut(key)) {
    const sec = body && typeof body.closest === 'function' ? body.closest('section') : null;
    if (sec && sec.parentNode) {
      // What the page keeps about the section's inside goes with it.
      if (openPop && typeof sec.contains === 'function' && sec.contains(openPop)) hidePop();
      if (key === 'agents') agentPanelAt = null;
      sec.parentNode.removeChild(sec);
    }
    return true;
  }
  if (body) return false;
  const list: unknown[] = vm && Array.isArray(vm.sections) ? vm.sections : [];
  const at = list.indexOf(key);
  if (at < 0) return true;
  let after: Element | null = null;
  for (let i = at - 1; i >= 0 && after === null; i--) {
    const k = list[i];
    // Only a key the page draws is looked for, and only by the body it writes.
    if (typeof k !== 'string' || renderer(k) === null) continue;
    const b = document.querySelector('[data-body="' + k + '"]');
    after = b && typeof b.closest === 'function' ? b.closest('section') : null;
  }
  if (after === null) after = document.querySelector('[data-sec="notices"]');
  if (after === null || typeof after.insertAdjacentHTML !== 'function') return true;
  after.insertAdjacentHTML('afterend', sectionHtml(key, render));
  glueLabels(after.nextElementSibling);
  isolateFigures(after.nextElementSibling);
  applyStyles();
  return true;
}

/**
 * Where the focus is inside `body`, to put it back after the body is rewritten; null when it is
 * elsewhere. On an item of the agent tree (1.6 L1) — or on the Copy ID button of its details,
 * which belong to it — `tree`: the item is found again by the path agentFocusPath keeps, taken
 * here. On a control otherwise, by what it does, what it names and which list it stands in. The
 * list matters because a running agent has two rows that do the same thing — one in the running
 * list, one in the tree — and a keyboard user on either has to come back to that one, not to
 * whichever comes first.
 */
function keepFocus(body: Element): AgentFocus | null {
  const el = document.activeElement as HTMLElement | null;
  if (!el || !body.contains || !body.contains(el)) return null;
  const li = agentItemOf(el);
  if (li) {
    agentFocusPath = agentPathOf(li);
    return { act: '', key: '', list: '', tree: true, copy: li !== el };
  }
  if (!el.dataset) return null;
  // 1.6 L3: the 7-day block's disclosure names no node; it is found again by what it does. 1.7 F1:
  // a button of the provider switch names the provider it shows. 1.9 A3: the language picker's button
  // by what it does, an item of its open list by the language it names. 1.14 A9: a chip of the filter bar by the
  // project, the model or the preset it names (a project's key may be '' — the "(no project)" chip), the bar's
  // folds and clear buttons by what they do.
  const act = el.dataset.act, key = el.dataset.key || '', src = el.dataset.src || '';
  const id = act === 'lang' ? el.dataset.id || '' : '';
  const bar = barNameOf(el);
  return act && (key || src || id || act === 'agentsWeek' || act === 'langOpen' || bar !== null || BAR_ACTS.indexOf(act) >= 0)
    ? { act: act, key: key, list: el.dataset.list || '', src: src, id: id, bar: bar === null ? undefined : bar } : null;
}

/** 1.14 A9: the filter bar's buttons that name nothing — each is found again by what it does. */
const BAR_ACTS = ['moreProjects', 'clearProjects', 'moreModels', 'clearModels', 'moreRanges', 'customDates', 'customRange', 'refresh'];

/** 1.14 A9: what a chip of the filter bar names — its project's key, its model or its preset —, else null. */
function barNameOf(el: Payload): string | null {
  const d = el && el.dataset ? el.dataset : null;
  if (!d) return null;
  if (d.act === 'project' && typeof d.project === 'string') return 'p|' + d.project;
  if (d.act === 'model' && typeof d.model === 'string') return 'm|' + d.model;
  if (d.act === 'range' && typeof d.preset === 'string') return 'r|' + d.preset;
  return null;
}

/** What keepFocus found: a control by what it does and whom it names, or an item of the tree. */
interface AgentFocus { act: string; key: string; list: string; src?: string; id?: string; bar?: string; tree?: boolean; copy?: boolean }

/**
 * Puts the focus back on the control that does the same thing to the same node, in the same
 * list — or, for the tree (1.6 L1), on the item with the same key, else on the nearest item above
 * it that is still drawn (a "more" line that is gone — its node shows every child now — hands it
 * to that node), else on the first item (the first session, or the group of earlier sessions when
 * no session is active, 1.7 F2); and back on the Copy ID button when it was there and
 * its item's details still stand. A control that is gone takes the focus nowhere.
 */
function restoreFocus(body: Element, f: AgentFocus): boolean {
  if (!body.querySelectorAll) return false;
  if (f.tree) return agentFocusBack(body, f.copy === true);
  const all = body.querySelectorAll<HTMLElement>('[data-act]');
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (el.dataset.act === f.act && (el.dataset.key || '') === f.key && (el.dataset.list || '') === f.list
      && (el.dataset.src || '') === (f.src || '') && (f.act !== 'lang' || (el.dataset.id || '') === (f.id || ''))
      && barNameOf(el) === (f.bar === undefined ? null : f.bar)) { el.focus(); return true; }
  }
  return false;
}

/**
 * 2.1.1 audit A5-2: a focused element of any section, as the rewrite can find it again — its tag, its id, its role, what
 * it describes itself by and every `data-*` attribute (what it does and whom it names: a sortable head's column, a chart
 * column's day, a chip's zone, the metric picker, a date field's role), and which of the body's elements with that same
 * signature it was. Never a figure the push may change (no label, no title). Null when the focus is not inside `body`.
 */
interface AnyFocus { tag: string; sig: string; nth: number }
function focusSig(el: Payload): string | null {
  if (!el || typeof el.tagName !== 'string' || !el.attributes) return null;
  const parts: string[] = [];
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    if (!a || typeof a.name !== 'string') continue;
    if (a.name === 'id' || a.name === 'role' || a.name === 'aria-describedby' || a.name.indexOf('data-') === 0) {
      parts.push(a.name + '=' + a.value);
    }
  }
  return el.tagName.toLowerCase() + '|' + parts.sort().join('|');
}
function keepAnyFocus(body: Element): AnyFocus | null {
  const el = document.activeElement as Payload;
  if (!el || el === body || !body.contains || !body.contains(el) || !body.querySelectorAll) return null;
  const sig = focusSig(el);
  if (sig === null) return null;
  const tag = el.tagName.toLowerCase();
  const same = body.querySelectorAll(tag);
  let nth = 0;
  for (let i = 0; i < same.length; i++) {
    if (same[i] === el) return { tag: tag, sig: sig, nth: nth };
    if (focusSig(same[i]) === sig) nth++;
  }
  return null;
}
function restoreAnyFocus(body: Element, f: AnyFocus): void {
  if (!body.querySelectorAll) return;
  const same = body.querySelectorAll<HTMLElement>(f.tag);
  let nth = 0;
  for (let i = 0; i < same.length; i++) {
    if (focusSig(same[i]) !== f.sig) continue;
    if (nth++ === f.nth) { if (typeof same[i].focus === 'function') same[i].focus(); return; }
  }
}

/**
 * 2.1.1 audit A5-2: the sideways offsets of a body's scrolling boxes — the tables' `.scroll` wrappers and the heat strip
 * (`.heat`, with the pin scrollHeat keeps on it) —, by their order in the body, put back on the boxes that replace them.
 * The heat strip's offset and pin go back before the fits run, so scrollHeat decides about the new strip as it would have
 * about the old one (pinned to the newest week unless the reader moved it); a table's after them, once its columns are
 * laid out.
 */
interface KeptScroll { sel: string; left: number; pin?: string }
function keepScroll(body: Element): KeptScroll[] {
  const out: KeptScroll[] = [];
  if (!body.querySelectorAll) return out;
  for (const sel of ['.scroll', '.heat']) {
    const all = body.querySelectorAll<HTMLElement>(sel);
    for (let i = 0; i < all.length; i++) {
      const el = all[i];
      out.push({ sel: sel, left: typeof el.scrollLeft === 'number' ? el.scrollLeft : 0, pin: el.dataset ? el.dataset.pin : undefined });
    }
  }
  return out;
}
function restoreScroll(body: Element, kept: KeptScroll[], sel: string): void {
  const mine = kept.filter(k => k.sel === sel);
  if (!mine.length || !body.querySelectorAll) return;
  const all = body.querySelectorAll<HTMLElement>(sel);
  for (let i = 0; i < all.length && i < mine.length; i++) {
    const el = all[i], k = mine[i];
    if (k.pin !== undefined && el.dataset) el.dataset.pin = k.pin;
    if (k.left !== 0) el.scrollLeft = k.left;
  }
}

/**
 * 2.1.1 audit A5-1: what the reader has typed into the bar's custom date fields and not applied yet — each field's value
 * where it differs from the one the bar drew (`value=`). Put back on the new field only while the bar draws the same range
 * there: a range the host changed is the new one.
 */
interface KeptDate { role: string; drawn: string; value: string }
function keepDates(body: Element): KeptDate[] {
  const out: KeptDate[] = [];
  if (!body.querySelectorAll) return out;
  const all = body.querySelectorAll<HTMLInputElement>('input[data-role]');
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    const drawn = el.getAttribute('value') || '';
    if (typeof el.value === 'string' && el.value !== drawn) out.push({ role: el.dataset.role || '', drawn: drawn, value: el.value });
  }
  return out;
}
function restoreDates(body: Element, kept: KeptDate[]): void {
  if (!kept.length || !body.querySelectorAll) return;
  const all = body.querySelectorAll<HTMLInputElement>('input[data-role]');
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    const k = kept.find(x => x.role === (el.dataset.role || ''));
    if (k && (el.getAttribute('value') || '') === k.drawn) el.value = k.value;
  }
}

/**
 * 1.9 P19 (§7c decision b): where the focus is on the page before a language switch rewrites it — the element's id,
 * and the control it is (keepFocus: a section's summary by its key, a chip or a button by what it does and whom it
 * names, an item of the agent tree by its path) —, or null when the focus is not on the page at all (on `<body>`, or
 * in another part of VS Code): then the switch takes it nowhere.
 */
interface WordsFocus { id: string; control: AgentFocus | null }
function focusBeforeWords(): WordsFocus | null {
  const el = document.activeElement as Payload;
  const root = document.getElementById('root');
  if (!el || el === document.body || !root || typeof root.contains !== 'function' || !root.contains(el)) return null;
  return { id: typeof el.id === 'string' ? el.id : '', control: keepFocus(root) };
}

/**
 * After the switch's whole render: the focus back on the element with the same id, else on the same control (the
 * same section's summary among them), else on the picker's button — the control the switch belongs to —, never on
 * `<body>`, where a rewritten page leaves it.
 */
function focusAfterWords(f: WordsFocus): void {
  const root = document.getElementById('root');
  const el = f.id ? document.getElementById(f.id) : null;
  if (el && root && typeof root.contains === 'function' && root.contains(el) && typeof el.focus === 'function') { el.focus(); return; }
  if (f.control && root && restoreFocus(root, f.control)) return;
  const btn = document.querySelector<HTMLElement>('[data-sec="provider"] .lng-btn');
  if (btn) btn.focus();
}

/** The item of the tree `el` is — or whose details panel holds it (the Copy ID button); null otherwise. */
function agentItemOf(el: Payload): HTMLElement | null {
  if (!el || typeof el.closest !== 'function') return null;
  const li = el.closest('li[role="treeitem"]');
  if (!li || typeof li.closest !== 'function' || !li.closest('.agtree')) return null;
  if (li === el) return li;
  const det = el.closest('.ag-details');
  return det && det.parentElement === li ? li : null;
}

/** An item of the tree as the keyboard knows it (AgentItemRef): its node's key, or its node's for a "more" line. */
function agentRefOf(li: Payload): AgentItemRef {
  const d = li && li.dataset ? li.dataset : {};
  return typeof d.more === 'string' ? { key: d.more, more: true } : { key: typeof d.key === 'string' ? d.key : '', more: false };
}

/** The item and every item above it in the tree, the nearest first. */
function agentPathOf(li: Payload): AgentItemRef[] {
  const out: AgentItemRef[] = [];
  let x = li;
  while (x && out.length <= AGENT_MAX_DEPTH + 1) {
    out.push(agentRefOf(x));
    const up = x.parentElement;
    x = up && typeof up.closest === 'function' ? up.closest('.agtree li[role="treeitem"]') : null;
  }
  return out;
}

/** The item of the node of `key` among the tree's items in `body` — never a "more" line — or null. */
function agentItemByKey(body: Element, key: string): HTMLElement | null {
  const items = Array.from(body.querySelectorAll<HTMLElement>('.agtree li[role="treeitem"]'));
  return items.find((x) => { const r = agentRefOf(x); return !r.more && r.key === key; }) || null;
}

/** Puts the focus back on the tree after a push (restoreFocus): the item, the nearest one above it, the first item. */
function agentFocusBack(body: Element, copy: boolean): boolean {
  const items = Array.from(body.querySelectorAll<HTMLElement>('.agtree li[role="treeitem"]'));
  for (let k = 0; k < agentFocusPath.length; k++) {
    const p = agentFocusPath[k];
    const li = items.find((x) => { const r = agentRefOf(x); return r.key === p.key && r.more === p.more; });
    if (!li) continue;
    const button = copy && k === 0 && li.querySelector ? li.querySelector<HTMLElement>(':scope > .ag-details .ag-copy') : null;
    (button || li).focus();
    return true;
  }
  if (items.length) { items[0].focus(); return true; }
  return false;
}

/**
 * 1.6 L1: the item that took the focus — by the keyboard, by a click on it or on its details, or
 * put back after a push — is the tree's one stop of the Tab key from now on: `tabindex` 0 on it,
 * −1 on the one before, and its details' Copy ID button (only its own) in the Tab order after it.
 */
function agentRove(li: HTMLElement): void {
  const tree = li.closest ? li.closest('.agtree') : null;
  if (!tree) return;
  tree.querySelectorAll<HTMLElement>('li[role="treeitem"][tabindex="0"]').forEach((x) => { if (x !== li) x.setAttribute('tabindex', '-1'); });
  li.setAttribute('tabindex', '0');
  tree.querySelectorAll<HTMLElement>('.ag-details .ag-copy').forEach((b) => {
    const det = b.closest ? b.closest('.ag-details') : null;
    b.setAttribute('tabindex', det && det.parentElement === li ? '0' : '-1');
  });
  agentFocusPath = agentPathOf(li);
}

/** An item of the tree for agentKeyMove: its level, whether it is a node with children and open, whether it is a "more" line. */
interface AgentKeyItem { level: number; parent: boolean; open: boolean; more: boolean }

/**
 * 1.6 L1: what a key does on the item `i` of the tree's drawn items, in document order (WAI-ARIA's
 * tree pattern): the item to move the focus to, or what to ask the host for — to open or close
 * the node (`toggle`), to select it or clear its selection (`select`), the next fifty children
 * (`more`) —, or null for a key that is not the tree's. The focus moves only; it selects nothing.
 *
 * - ↓ / ↑: the next / the previous item; Home / End: the first / the last.
 * - →: a closed node opens; on an open one the focus goes to its first child; elsewhere nothing.
 * - ←: an open node closes; elsewhere the focus goes to the item above it, if there is one.
 * - Enter, Space: a node is selected — or, whose details stand under its row, cleared —; on a
 *   "more" line the next fifty. 1.7 F2: on the group of earlier sessions, whose row is a toggle
 *   (agentNode), the same target opens and closes it.
 *
 * 1.13 A2 rule 6 (§7a Q12): → and ← follow the layout — in a right-to-left page the children are indented to the left,
 * so ← opens a closed node and goes to the first child, → closes and goes to the parent: the arrow points where the
 * thing is. ↑/↓, Home, End, Enter and Space are the same in either direction.
 */
function agentKeyMove(items: AgentKeyItem[], i: number, key: string): { focus?: number; act?: 'toggle' | 'select' | 'more' } | null {
  const it = items[i];
  if (!it) return null;
  const last = items.length - 1;
  // The key as a left-to-right tree reads it: in a right-to-left page ← is the → below, → the ←.
  const k = DIR !== 'rtl' ? key : key === 'ArrowLeft' ? 'ArrowRight' : key === 'ArrowRight' ? 'ArrowLeft' : key;
  switch (k) {
    case 'ArrowDown': return { focus: Math.min(i + 1, last) };
    case 'ArrowUp': return { focus: Math.max(i - 1, 0) };
    case 'Home': return { focus: 0 };
    case 'End': return { focus: last };
    case 'ArrowRight':
      if (it.more || !it.parent) return { focus: i };
      if (!it.open) return { act: 'toggle' };
      return { focus: i < last && items[i + 1].level === it.level + 1 ? i + 1 : i };
    case 'ArrowLeft':
      if (!it.more && it.parent && it.open) return { act: 'toggle' };
      for (let j = i - 1; j >= 0; j--) if (items[j].level < it.level) return { focus: j };
      return { focus: i };
    case 'Enter':
    case ' ':
      return { act: it.more ? 'more' : 'select' };
    default:
      return null;
  }
}

/** An item as agentKeyMove reads it, from the attributes agentNode and agentMoreRow write. */
function agentKeyItem(li: HTMLElement): AgentKeyItem {
  const level = Number(li.getAttribute('aria-level'));
  const exp = li.getAttribute('aria-expanded');
  return { level: Number.isFinite(level) && level >= 1 ? level : 1, parent: exp === 'true' || exp === 'false',
    open: exp === 'true', more: !!li.dataset && typeof li.dataset.more === 'string' };
}

/** The mouse's target inside an item that does what a key asked for: its toggle, its row, its "more" words. */
function agentControlOf(li: HTMLElement, what: 'toggle' | 'select' | 'more'): HTMLElement | null {
  const cls = what === 'toggle' ? 'ag-fold' : what === 'select' ? 'ag-row' : 'ag-more';
  const el = li.querySelector ? li.querySelector<HTMLElement>(':scope > .ag-line > .' + cls) : null;
  return el && el.dataset && el.dataset.act ? el : null;
}

/**
 * The CSP forbids inline style attributes; values set through the CSSOM are unaffected.
 * Each selector names the very attribute the line below reads, so the value is there.
 */
function applyStyles(): void {
  styleIn(document);
  applyFits();
}

/** The styles `applyStyles` writes, for the elements inside `root` (2.1.3 F3, review R3-1: a fragment's own body). */
function styleIn(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('[data-w]').forEach(el => { el.style.width = el.dataset.w! + '%'; });
  root.querySelectorAll<HTMLElement>('[data-bh]').forEach(el => { el.style.height = el.dataset.bh! + '%'; });
  // 1.13 A2 rule 7 (§7a Q3): the quota bars' parts and marks from the bar's inline start — the left edge left to right,
  // the right edge right to left; data-x is the bar's only such attribute (the charts place by data-b and data-bh).
  root.querySelectorAll<HTMLElement>('[data-x]').forEach(el => { el.style.insetInlineStart = el.dataset.x! + '%'; });
  root.querySelectorAll<HTMLElement>('[data-b]').forEach(el => { el.style.bottom = el.dataset.b! + '%'; });
  // 1.6 N2: a details panel inside a nested entry of the agent tree steps back out of the levels
  // above it (the stylesheet multiplies the level by the indent of one).
  root.querySelectorAll<HTMLElement>('[data-ind]').forEach(el => { el.style.setProperty('--ag-ind', el.dataset.ind!); });
}

/** The page's width without its vertical scroll bar; 0 where there is no document element (2.1.3 F3, review R3-1). */
function pageWidth(): number {
  const de = document.documentElement;
  return de ? de.clientWidth : 0;
}

/**
 * 2.1.3 F3 (review R3-1): `applyStyles` for a fragment — the styles of the body it rewrote, and only the fits whose
 * targets that body holds: the chart's two, the tables' scroll hint, the heat map's pin, the agent rows' three. Each fit's
 * targets live in one section, and the others' widths move only with the page's: when the rewrite brought a vertical
 * scroll bar or took one away (`width`, the page's width before it), every fit runs, as after a whole render. A footer
 * fragment re-measured every agent row, the chart and every table; one reply of a running session pushes ten fragments.
 */
function applyStylesIn(body: Element, width: number): void {
  // A body that cannot be asked for its elements (a test's stand-in) is styled and fitted with the whole page.
  if (typeof body.querySelectorAll !== 'function') {
    applyStyles();
    return;
  }
  styleIn(body);
  if (pageWidth() !== width) {
    applyFits();
    return;
  }
  const holds = (sel: string): boolean => body.querySelectorAll(sel).length > 0;
  if (holds('.chart')) {
    fitChart();
    fitBands();
  }
  if (holds('.scroll')) fitScroll();
  if (holds('.heat')) scrollHeat();
  if (holds('.ag-fig') || holds('.ag-model')) {
    fitAgentNames();
    fitAgentFigures();
    fitGuides();
  }
  noteFittedOpen(body);
}

/**
 * The decisions that need a measured page rather than a view model: which labels fit, which of
 * the chart's bands are thin (1.7 P7b), which tables are cut off, where the heat map should start,
 * how much of an agent row's name and figures the row has room for, and where the tree's guide
 * lines give way to its open details panel (1.8 L-4). Run after every whole render, on a resize and when
 * a folded section opens (1.8 L-6: all of them); a fragment runs those its body needs (2.1.3 R3-1, applyStylesIn). VS Code 1.138 (Chromium 148) lays out a closed
 * section's content when a script measures it, so a render fits a folded section as it fits an open
 * one; the run on opening is a robustness rule, for an engine that lays out nothing of a closed
 * section (Chromium before 131; the harness's `chartclosedlegacy` pages emulate one) and would give a
 * chart drawn there no width to thin its labels by. Each one undoes what it set before it measures,
 * so running it again changes nothing that is already right.
 */
function applyFits(): void {
  fitChart();
  fitBands();
  fitScroll();
  scrollHeat();
  fitAgentNames();
  fitAgentFigures();
  fitGuides();
  noteFittedOpen();
}

/**
 * 2.1.2 C2 (audit A5-6): each section's <details>, open or not, as the last run of every fit left it. A render writes
 * `<details open>` for every unfolded section, and the browser queues a toggle event for each one it creates open —
 * up to one per section after a whole render, each of which ran every fit over the whole page again, though the
 * render's own fit (in `applyStyles`, before it returns) had fitted that very state. A toggle whose section is open
 * or closed as the last fit saw it now runs none; one that opened or closed a section since — the reader's click —
 * runs them all at once, as 1.8 L-6 asks.
 */
let fittedOpen = new WeakMap<object, boolean>();

function noteFittedOpen(within?: Element): void {
  if (typeof document.querySelectorAll !== 'function') return;
  // 2.1.3 FP (review B-5): after a fragment, only its own section's state — the others are as their last fit saw them,
  // and a reader's toggle of one still queued runs every fit.
  const own = within && typeof within.closest === 'function' ? within.closest('section > details') as Payload : null;
  if (own && typeof own === 'object') {
    fittedOpen.set(own, own.open === true);
    return;
  }
  fittedOpen = new WeakMap<object, boolean>();
  const all = document.querySelectorAll('section > details');
  for (let i = 0; i < all.length; i++) {
    const d = all[i] as Payload;
    if (d && typeof d === 'object') fittedOpen.set(d, d.open === true);
  }
}

/** 2.1.2 C2 (audit A5-6): whether a toggle event opened or closed a section since the last fit — unknown: yes. */
function toggleChangedFit(ev: Payload): boolean {
  const d = ev && ev.target;
  if (!d || typeof d !== 'object' || !fittedOpen.has(d)) return true;
  return fittedOpen.get(d) !== (d.open === true);
}

/**
 * 1.8 L-4: the tree's details panel paints no colour of its own (the view may stand in the side bar
 * or in the panel, and a webview is not told which), so the guide lines give way to it: every item of
 * a group whose vertical — its `::before`, from the item's top down to its bottom, the last item's down
 * to its stub — crosses the open panel's border box wears `ag-gap`, with `--ag-gap-t` and `--ag-gap-b`
 * the panel's top and bottom relative to the item's own top, 1 px clear of it each way; the stylesheet
 * clips the vertical there. Every other item loses the class and both values. Only the tree's panel:
 * the running list's and the 7-day block's stand outside `.agtree` and have no lines. All measured
 * first, then all written; the clip moves no box. A panel inside a folded section is measured where
 * it stands, since VS Code 1.138 (Chromium 148) lays a closed section out when a script measures it;
 * in an engine that lays out nothing of a closed section it has no height and nothing to give way
 * to, and is fitted again when the section opens (applyFits).
 */
function fitGuides(): void {
  const items = document.querySelectorAll<HTMLElement>('.agtree ul[role="group"] > li');
  if (!items.length) return;
  const panel = document.querySelector<HTMLElement>('.agtree .ag-details');
  const box = panel && typeof panel.getBoundingClientRect === 'function' ? panel.getBoundingClientRect() : null;
  const open = !!box && box.bottom - box.top > 0;
  const plan: Array<{ li: HTMLElement; gap: { t: number; b: number } | null }> = [];
  items.forEach(li => {
    let gap: { t: number; b: number } | null = null;
    if (open && box && typeof li.getBoundingClientRect === 'function') {
      const b = li.getBoundingClientRect();
      const v = typeof getComputedStyle === 'function' ? getComputedStyle(li, '::before') : null;
      const top = b.top + ((v && parseFloat(v.top)) || 0);
      const h = v ? parseFloat(v.height) : NaN;
      const bottom = Number.isFinite(h) ? top + h : b.bottom;
      if (top < box.bottom && bottom > box.top) {
        const r2 = (n: number): number => Math.round(n * 100) / 100;
        gap = { t: r2(box.top - top - 1), b: r2(box.bottom - top + 1) };
      }
    }
    plan.push({ li: li, gap: gap });
  });
  plan.forEach(x => {
    if (!x.li.classList || !x.li.style) return;
    if (x.gap) {
      x.li.classList.add('ag-gap');
      x.li.style.setProperty('--ag-gap-t', x.gap.t + 'px');
      x.li.style.setProperty('--ag-gap-b', x.gap.b + 'px');
    } else {
      x.li.classList.remove('ag-gap');
      x.li.style.removeProperty('--ag-gap-t');
      x.li.style.removeProperty('--ag-gap-b');
    }
  });
}

/**
 * 1.6 P7b: an agent's model, where its row's name has no room for it, gives way on an ellipsis
 * (see agentLabel) — while the room it has left holds its dot and the ellipsis, " · …"; below that
 * it would be a sliver of a dot, which says nothing, and it is taken off the name whole
 * (`ag-gone`, out of sight and still in the page for a screen reader) so the name reads
 * "workflow-subagent · f6a7", the whole name in its title. Measured first for every name and
 * written after; run with the page's other fits, and when a closed section opens.
 */
function fitAgentNames(): void {
  const models = document.querySelectorAll<HTMLElement>('.ag-label > .ag-model');
  if (!models.length) return;
  models.forEach(m => { if (m.classList) m.classList.remove('ag-gone'); });
  const off: HTMLElement[] = [];
  models.forEach(m => {
    // 1.13 fix pass 2 (Review L C-F1): right to left the model's id is cut in its own box (`ag-lid`, a
    // box there only: left to right it is none, `display: contents`, of no width to measure) — the part
    // itself then holds its dot and that box, and overflows no more.
    const id = typeof m.querySelector === 'function' ? m.querySelector<HTMLElement>(':scope > .ag-lid') : null;
    const cut = m.scrollWidth > m.clientWidth + 0.5 || (!!id && id.clientWidth > 0 && id.scrollWidth > id.clientWidth + 0.5);
    if (typeof m.getBoundingClientRect !== 'function' || !cut) return;
    const size = (typeof getComputedStyle === 'function' ? parseFloat(getComputedStyle(m).fontSize) : NaN) || 13;
    // " · …": the dot and its two spaces, and the ellipsis — 1.9 of the font's size.
    if (m.getBoundingClientRect().width < size * AGENT_MODEL_ROOM_EM) off.push(m);
  });
  off.forEach(m => m.classList.add('ag-gone'));
}

/**
 * 1.13 A2 rule 6: the x a figures' line's parts may reach — its content's inline end with `ellipsis` px left for the
 * line's own "\u00a0…": the right edge of the content box left to right (its left edge plus its client width, as since
 * 1.6), the left edge right to left, where the line ends. `box` is the line's border box, `clientWidth` its content.
 */
function figureRoom(box: { left: number; right: number }, clientWidth: number, ellipsis: number, dir: 'ltr' | 'rtl'): number {
  return dir === 'rtl' ? box.right - clientWidth + ellipsis : box.left + clientWidth - ellipsis;
}

/** 1.13 A2 rule 6: whether a part's box passes the room — ends right of it left to right, left of it right to left. */
function pastRoom(part: { left: number; right: number }, room: number, dir: 'ltr' | 'rtl'): boolean {
  return dir === 'rtl' ? part.left < room : part.right > room;
}

/** 1.13 A2 rule 6: the width from a box's inline start to the room — what a part cut at the room keeps of itself. */
function roomFrom(box: { left: number; right: number }, room: number, dir: 'ltr' | 'rtl'): number {
  return dir === 'rtl' ? box.right - room : room - box.left;
}

/**
 * 1.6 N6: an agent row's figures are one line (see agentFigLine). Where a narrow sidebar leaves
 * that line too little room, its last parts come off it whole — on an agent's row the tally's last
 * counts first, then the tally, the silence, the clock; on a session's, a run's and a collector's
 * the span or the duration first, then the tally's last counts (1.6 P7b, P10c) — and the line ends
 * on "…" (`ag-cut`):
 * what stays is never a figure torn in two, and the row never takes a third line. A part taken off stays in the page for
 * a screen reader (`ag-gone` hides it from the eye alone — its text at no size, still in the line:
 * 1.6 P10c, so a screen reader hears it with no space of its own before the next comma), so the row
 * still says everything to the ear, and the details panel says everything to the eye. The first part — the usage, with its ⚠ —
 * always stays. 1.6 O4: the agent hook's marker right after it comes off last, and only when it has
 * less room than AGENT_HOOK_ROOM_EM: with more, the parts behind it come off and its words are cut
 * where the line's ellipsis begins (`ag-hook-cut`, its width set through the CSSOM). Measured first for every line and written after, so a page of rows is laid out twice
 * at most; run after every render, on a resize, when a closed section opens, and when the clock
 * grows a line (tickLive). A page without such a line costs one query.
 */
function fitAgentFigures(): void {
  const lines = document.querySelectorAll<HTMLElement>('.ag-fig');
  if (!lines.length) return;
  lines.forEach(el => {
    if (!el.classList) return;
    el.classList.remove('ag-cut');
    el.querySelectorAll<HTMLElement>('.ag-gone').forEach(p => p.classList.remove('ag-gone'));
    el.querySelectorAll<HTMLElement>('.ag-hook-cut').forEach(h => { h.classList.remove('ag-hook-cut'); h.style.maxWidth = ''; });
  });
  const plan: Array<{ el: HTMLElement; gone: HTMLElement[]; hook: { el: HTMLElement; w: number } | null }> = [];
  lines.forEach(el => {
    if (typeof el.getBoundingClientRect !== 'function' || !(el.scrollWidth > el.clientWidth + 0.5)) return;
    const parts = Array.from(el.children).filter(p => p.classList && p.classList.contains('ag-fp')
      && !(p as HTMLElement).hidden) as HTMLElement[];
    // The room the ellipsis needs at the end of the line: a no-break space and the ellipsis. 1.13 A2 rule 6: the end in
    // the page's direction (figureRoom) — the parts that give way are the last ones in reading order either way.
    const size = (typeof getComputedStyle === 'function' ? parseFloat(getComputedStyle(el).fontSize) : NaN) || 11;
    const room = figureRoom(el.getBoundingClientRect(), el.clientWidth, size * 1.4, DIR);
    // 1.6 O4: the agent hook's marker, where the line has one — right after the usage.
    const hookAt = parts.findIndex(p => typeof p.querySelector === 'function' && !!p.querySelector('.ag-hook'));
    const hookEl = hookAt >= 0 ? parts[hookAt].querySelector<HTMLElement>('.ag-hook') : null;
    let keep = parts.length;
    while (keep > 1 && pastRoom(parts[keep - 1].getBoundingClientRect(), room, DIR)) {
      // The marker is what the row is there to say while an agent waits: with the parts behind it
      // off the line, it gives way on the ellipsis while it has AGENT_HOOK_ROOM_EM left.
      if (hookEl && keep - 1 === hookAt && roomFrom(hookEl.getBoundingClientRect(), room, DIR) >= size * AGENT_HOOK_ROOM_EM) break;
      keep--;
    }
    const shrink = hookEl && keep - 1 === hookAt && pastRoom(parts[hookAt].getBoundingClientRect(), room, DIR)
      ? { el: hookEl, w: Math.max(0, Math.floor(roomFrom(hookEl.getBoundingClientRect(), room, DIR))) } : null;
    plan.push({ el: el, gone: parts.slice(keep), hook: shrink });
  });
  plan.forEach(x => {
    x.el.classList.add('ag-cut');
    x.gone.forEach(p => p.classList.add('ag-gone'));
    // Its words cut at the room left, the line's own ellipsis after them: "waiting for appr…".
    if (x.hook) {
      x.hook.el.classList.add('ag-hook-cut');
      x.hook.el.style.maxWidth = x.hook.w + 'px';
    }
  });
}

/**
 * Labels are thinned by the width one column actually has. A label per column is only
 * readable above roughly 30 px; below that every n-th one is shown and the rest keep their
 * slot empty, so the ones that remain still sit over their own column. No number is lost:
 * every column carries its total in the title.
 */
function fitChart(): void {
  const chart = document.querySelector('.chart');
  if (!chart) return;
  const n = chart.children.length;
  const width = chart.clientWidth;
  if (!n || width <= 0) return;
  const per = (width - (n - 1) * 2) / n;
  const values = chart.querySelectorAll<HTMLElement>('.vlabel');
  const vEvery = per >= 30 ? 1 : Math.ceil(30 / Math.max(per, 1));
  values.forEach(el => { el.hidden = (Number(el.dataset.i) % vEvery) !== 0; });
  const axis = document.querySelector('.plot + .axis');
  if (!axis) return;
  const aEvery = per >= 34 ? 1 : Math.ceil(34 / Math.max(per, 1));
  axis.querySelectorAll('span').forEach(el => {
    // The text lives in the inner element that centres the overflow; writing it on the slot
    // itself would throw that element away on the first resize.
    const inner = el.firstElementChild || el;
    inner.textContent = (Number(el.dataset.i) % aEvery) === 0 ? (el.dataset.l || '') : '';
  });
}

/**
 * 1.7 P7b: the height below which a band of the chart is thin (CSS px) — where a forced-colours
 * theme's 1 px ring of the page colour, drawn inside the band at the top and at the bottom, would
 * cover it whole or leave it a line and read as a gap in the column.
 */
const BAND_THIN_PX = 4;

/**
 * 1.7 P7b: every band of the chart drawn under BAND_THIN_PX tall wears `band-thin`, and every other
 * band does not. The stylesheet's forced-colours block leaves such a band its pattern or its solid
 * paint and no ring (the rule of the chart's bands by model, 1.7 D-B); outside that mode the class
 * changes nothing. Measured, not computed from the band's share of the plot: the height is what the
 * browser drew — the plot's height, the column's value label above the bands — and a class the
 * browser does not lay out by cannot move it (an outline takes no room). All read first, then all
 * written. A chart inside a folded section has its height — VS Code 1.138 (Chromium 148) lays a
 * closed section out when a script measures it — and is fitted as any other; in an engine that lays
 * out nothing of a closed section it has none, keeps what it has, and is fitted when the section
 * opens (applyFits).
 */
function fitBands(): void {
  const chart = document.querySelector<HTMLElement>('.chart');
  if (!chart || !(chart.clientHeight > 0)) return;
  const bands = Array.from(chart.querySelectorAll<HTMLElement>('.seg'));
  const thin = bands.map(b => typeof b.getBoundingClientRect === 'function' && b.getBoundingClientRect().height < BAND_THIN_PX);
  bands.forEach((b, i) => {
    if (thin[i]) b.classList.add('band-thin');
    else b.classList.remove('band-thin');
  });
}

/**
 * A table wider than its box scrolls, but nothing said so: at sidebar width five of the
 * twelve columns are simply not there. The hint is added only once the browser has measured
 * an overflow, and removed again when there is none.
 */
function fitScroll(): void {
  document.querySelectorAll('.scroll').forEach(el => {
    const over = el.scrollWidth > el.clientWidth + 1;
    const next = el.nextElementSibling;
    const hint = next && next.classList && next.classList.contains('scrollhint')
      ? (next as HTMLElement) : null;
    if (hint) { hint.hidden = !over; return; }
    if (!over) return;
    el.insertAdjacentHTML('afterend',
      '<div class="meta scrollhint">' + tr('scroll sideways for the remaining columns →') + '</div>');
    glueLabels(el.nextElementSibling);
    isolateFigures(el.nextElementSibling);
  });
}

/**
 * A year of weeks does not fit a sidebar, and the left end is the oldest — for a fresh
 * install that is a wall of empty squares. Start at the newest week; the strip still scrolls,
 * and a reader who moved it is left alone.
 *
 * Pinning once was not enough. Narrowing the sidebar leaves the scroll offset where it is
 * while the scrollable width grows underneath it, so the strip that was at its newest week
 * ends up in the middle of last spring. The offset we set is remembered instead: as long as
 * the strip is still where we left it — or already at its right end, which is where the
 * browser clamps it when the sidebar is widened — it is pinned again on every render and
 * every resize. Anywhere else is the reader's doing and is not touched.
 * 1.13 A2 rule 1 (§7a Q1): the strip is a box kept left to right (`dir="ltr"`), so its right end is the newest week in a
 * right-to-left page too, and `scrollLeft = max` pins it there — in a right-to-left box the offset is 0 at the right end
 * and negative toward the left, and the same assignment clamped to 0 left the oldest weeks on screen.
 */
function scrollHeat(): void {
  document.querySelectorAll<HTMLElement>('.heat').forEach(el => {
    const max = el.scrollWidth - el.clientWidth;
    if (max <= 0) { el.dataset.pin = ''; return; }
    const pin = el.dataset.pin;
    const ours = pin === undefined || pin === ''
      || Math.abs(el.scrollLeft - Number(pin)) <= 1 || el.scrollLeft >= max - 1;
    if (!ours) return;
    el.scrollLeft = max;
    // What the element actually took, not what we asked for: a browser that clamps or rounds
    // the offset would otherwise look like a reader on the very next pass.
    el.dataset.pin = String(el.scrollLeft);
  });
}

// -- events -----------------------------------------------------------------

function act(el: HTMLElement): void {
  const a = el.dataset.act;
  if (a === 'range') post({ type: 'setRange', preset: el.dataset.preset });
  else if (a === 'customRange') {
    const from = document.querySelector<HTMLInputElement>('[data-role="from"]');
    const to = document.querySelector<HTMLInputElement>('[data-role="to"]');
    if (from && to && from.value && to.value) post({ type: 'setRange', from: from.value, to: to.value });
  } else if (a === 'refresh') post({ type: 'refresh' });
  else if (a === 'cmd') post({ type: 'command', id: el.dataset.id });
  else if (a === 'sort') {
    const key = el.dataset.key;
    const dir = vm.models.sort.key === key && vm.models.sort.dir === 'desc' ? 'asc' : 'desc';
    post({ type: 'setSort', key: key, dir: dir });
  } else if (a === 'providerView') {
    // 1.7 F1: one provider, or every one. The pressed button asks for nothing; another asks the
    // host, which keeps the choice, clears the model chips and pushes the page below the switch.
    const s = el.dataset.src;
    if (!s || s === providerShown() || (s !== 'all' && SRC_IDS.indexOf(s) < 0)) return;
    post({ type: 'setProvider', provider: s });
  } else if (a === 'langOpen') {
    // 1.9 A3: the picker's button opens the list — the focus on its checked item — or closes it again.
    setLanguageOpen(!langOpen, langOpen ? 'button' : 'checked');
  } else if (a === 'lang') {
    chooseLanguage(el);
  } else if (a === 'model') {
    const m = el.dataset.model;
    const list = vm.ui.models.slice();
    const i = list.indexOf(m);
    if (i >= 0) list.splice(i, 1); else list.push(m);
    // 1.14 §0a.8: every filter message carries the project chips too — the host reads a message without them as none.
    post({ type: 'setFilter', providers: vm.ui.providers, models: list, projects: pressedProjects() });
  } else if (a === 'clearModels') {
    post({ type: 'setFilter', providers: vm.ui.providers, models: [], projects: pressedProjects() });
  } else if (a === 'moreModels') { allModels = !allModels; renderSection('controls'); }
  else if (a === 'project') {
    // 1.14 A5 rule 1: the chip's key toggled in the pressed chips' keys; the model chips go along as they stand.
    const k = el.dataset.project;
    if (typeof k !== 'string') return;
    const list = pressedProjects();
    const i = list.indexOf(k);
    if (i >= 0) list.splice(i, 1); else list.push(k);
    post({ type: 'setFilter', providers: vm.ui.providers, models: vm.ui.models, projects: list });
  } else if (a === 'clearProjects') {
    post({ type: 'setFilter', providers: vm.ui.providers, models: vm.ui.models, projects: [] });
  } else if (a === 'moreProjects') { allProjects = !allProjects; renderSection('controls'); }
  else if (a === 'moreRanges') { allRanges = !allRanges; renderSection('controls'); }
  else if (a === 'customDates') { showDates = !showDates; renderSection('controls'); }
  else if (a === 'section') post({ type: 'toggleSection', key: el.dataset.key });
  else if (a === 'compositionCache') post({ type: 'setCompositionCache', mode: el.dataset.mode });
  else if (a === 'sectionSettings') post({ type: 'openSectionSettings', key: el.dataset.key });
  else if (a === 'heatmapMetric') post({ type: 'setHeatmapMetric', metric: el.dataset.metric });
  else if (a === 'hourZone') post({ type: 'setHourZone', zone: el.dataset.zone });
  else if (a === 'drill') post({ type: 'drill', day: el.dataset.day || null });
  else if (a === 'costLine') { costLine = !costLine; renderSection('chart'); }
  else if (a === 'chartSplit') {
    // 1.6 O2: the other split than the one the chart was drawn with; the host keeps it and pushes
    // the chart again.
    post({ type: 'setChartSplit', split: vm.chart && vm.chart.split === 'agents' ? 'model' : 'agents' });
  }
  else if (a === 'agentToggle') {
    // Opens a closed node or closes an open one; the host keeps which, so it survives a reload.
    const key = el.dataset.key;
    if (key) post({ type: 'agentToggle', key: key });
  } else if (a === 'agentMore') {
    // The next fifty children of an open node; the host keeps how many, as it keeps the open ones.
    const key = el.dataset.key;
    if (key) post({ type: 'agentMore', key: key });
  } else if (a === 'agentsWeek') {
    // 1.6 L3: opens or closes the 7-day block; the host keeps which, as it keeps the open nodes.
    post({ type: 'agentsWeek' });
  } else if (a === 'agentSelect') {
    // The row whose details are open under it closes them again: a second click clears the
    // selection. 1.6 N2: any other row opens them under itself — the same node's other row too,
    // which moves them there — and says which list it stands in: the tree, the running list, or
    // (1.6 L3) the 7-day block's largest agents.
    const key = el.dataset.key;
    const list = el.dataset.list;
    const from = list === 'now' || list === 'week' ? list : 'tree';
    if (!key) return;
    const open = agentPanelAt !== null && agentPanelAt.key === key && agentPanelAt.from === from;
    post(open ? { type: 'agentSelect', key: null } : { type: 'agentSelect', key: key, from: from });
  }
}

function target<T extends Element = HTMLElement>(ev: Event, sel: string): T | null {
  const t = ev.target as Element | null;
  return t && t.closest ? t.closest<T>(sel) : null;
}
document.addEventListener('click', (ev) => {
  const el = target(ev, '[data-act]');
  if (!el || !vm) return;
  // 1.10 A2: the Prompts section's controls read the click's count (a single click, a double-click).
  if (promptClick(el, typeof ev.detail === 'number' ? ev.detail : 0)) return;
  // The gear lives inside the <summary>, whose default action is the fold: without both of
  // these, opening the settings would close the section on the way out.
  if (el.dataset.act === 'sectionSettings') { ev.stopPropagation(); ev.preventDefault(); }
  act(el);
});
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter' && ev.key !== ' ') return;
  const el = target(ev, '[data-act]');
  if (!el || !vm) return;
  // The same for the keyboard: the key press acts on the gear and stops there, so the press
  // that opens the settings does not fold the section under it.
  if (el.dataset.act === 'sectionSettings') {
    ev.stopPropagation();
    ev.preventDefault();
    act(el);
    return;
  }
  // A <summary> turns Enter and Space into a click of its own; acting here as well would
  // toggle the section twice and leave the fold where it started.
  if (el.tagName !== 'BUTTON' && el.tagName !== 'SELECT' && el.tagName !== 'SUMMARY') {
    ev.preventDefault();
    act(el);
  }
});
document.addEventListener('change', (ev) => {
  const el = target<HTMLSelectElement>(ev, '[data-act="metric"]');
  if (el && vm) post({ type: 'setMetric', metric: el.value });
});

// -- 1.9 A6: the language picker's keys, its outside click, its focus -----------------
//
// On the button ↓ and ↑ open the list too (Enter and Space are the button's own click, act). In the
// open list the keys of langKeyMove; Enter and Space on an item are the page's handler above (act →
// chooseLanguage), so an item asks for nothing a click would not. Tab closes the list without a choice
// and is not prevented: the focus is put on the button first, and Tab moves on from there.
document.addEventListener('keydown', (ev) => {
  if (!vm || ev.altKey || ev.ctrlKey || ev.metaKey) return;
  const t = ev.target as Payload;
  if (!t || typeof t.closest !== 'function') return;
  if (t.classList && t.classList.contains('lng-btn')) {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); setLanguageOpen(true, 'checked'); }
    else if (ev.key === 'Escape' && langOpen) { ev.preventDefault(); setLanguageOpen(false, 'button'); }
    return;
  }
  if (!langOpen || typeof t.getAttribute !== 'function' || t.getAttribute('role') !== 'menuitemradio' || !t.closest('.lng-pop')) return;
  const items = languageItems(pickerBox());
  const move = langKeyMove(items.length, items.indexOf(t), ev.key, languageNames(items));
  if (move === null || move.choose) return;
  if (move.close === 'tab') { setLanguageOpen(false, 'button'); return; }
  ev.preventDefault();
  if (move.close === 'button') { setLanguageOpen(false, 'button'); return; }
  const to = typeof move.focus === 'number' ? items[move.focus] : null;
  if (to) to.focus();
});
// A pointer pressed anywhere outside the picker closes the list; where the focus goes is the click's.
document.addEventListener('pointerdown', (ev) => {
  if (!langOpen) return;
  const t = ev.target as Payload;
  if (t && typeof t.closest === 'function' && t.closest('.lng')) return;
  setLanguageOpen(false, null);
}, true);
// A reader who moves on before the host has answered a choice keeps the focus where they put it: the
// render that brings the words no longer takes it back to the button.
document.addEventListener('focusin', (ev) => {
  if (!focusLanguageAfterRender) return;
  const t = ev.target as Payload;
  if (!(t && t.classList && t.classList.contains('lng-btn'))) focusLanguageAfterRender = false;
});

// -- explanations: any block that carries data-explain and a .pop of its own ------------
//
// The key figures and the quota windows share one mechanism: the block is focusable, points
// at its panel with aria-describedby, and the panel opens on hover and on focus, closes on
// leave, blur and Escape, and hangs from whichever edge keeps it on the page.

/** The explanation currently open; opening a second one closes it. */
let openPop: HTMLElement | null = null;

function hidePop(): void {
  // A re-render can have taken the node out of the document underneath us. Hiding a detached
  // element is harmless, and dropping the reference is what matters.
  if (openPop) openPop.hidden = true;
  openPop = null;
}

/**
 * Opens one card's explanation. Which side it hangs from is measured, not assumed: a card in
 * the right half of the grid would push a left-anchored popover off the page, and the panel
 * is anything from a 260 px sidebar to a full editor column.
 *
 * It is the block's own panel that opens; a sparkline inside the block has a popover of its
 * own, and that one belongs to the hover.
 */
function showPop(card: Element): void {
  // The block's own popover, never a descendant: a quota window with history carries the
  // sparkline's hover label inside .sparkbox as well, it is written before the explanation,
  // and a plain '.pop' lookup answers in tree order — so it would find the empty one.
  const pop = card.querySelector ? card.querySelector<HTMLElement>(':scope > .pop') : null;
  if (!pop) return;
  hidePop();
  const box = card.getBoundingClientRect ? card.getBoundingClientRect() : null;
  const width = window.innerWidth || 0;
  if (box && width && box.left + box.width / 2 > width / 2) pop.classList.add('right');
  else pop.classList.remove('right');
  pop.hidden = false;
  openPop = pop;
}

/**
 * The block itself, never one of its children: mouseenter and mouseleave fire for the inner
 * elements as well, and a pointer crossing onto the sparkline is not a pointer leaving the
 * block. The popover is a child of the block, so hovering it keeps the block hovered.
 */
function explainCard(ev: Event): HTMLElement | null {
  const t = ev.target as HTMLElement | null;
  return t && t.hasAttribute && t.hasAttribute('data-explain') ? t : null;
}

/**
 * What a section refresh has to put back: the open explanation, by id, and whether the
 * keyboard focus was on its block. The quota section refreshes every few seconds while the
 * prompt-cache countdown ticks, and a refresh that closed the panel under the reader — or
 * dropped the focus a keyboard user had just placed — would make the explanation unreadable.
 */
function keepPop(body: Element): { id: string; focused: boolean } | null {
  if (!openPop || !body.contains || !body.contains(openPop)) return null;
  // The focus counts only when it sits on the explained block itself: with nothing focused
  // the active element is the page body, which contains every panel there is, and a hover
  // must not turn into a focus on the next refresh.
  const active = document.activeElement;
  const focused = !!(active && active.hasAttribute && active.hasAttribute('data-explain')
    && active.contains && active.contains(openPop));
  return { id: openPop.id, focused: focused };
}

function restorePop(keep: { id: string; focused: boolean } | null): void {
  if (!keep || !keep.id) return;
  const pop = document.getElementById(keep.id);
  const card = pop && pop.closest ? pop.closest<HTMLElement>('[data-explain]') : null;
  if (!card) { openPop = null; return; }
  if (keep.focused && card.focus) card.focus();
  showPop(card);
}

// mouseenter, mouseleave, focus and blur do not bubble; a capture-phase listener sees them
// all the same, so one pair of listeners survives every re-render of the section.
document.addEventListener('mouseenter', (ev) => {
  const card = explainCard(ev);
  if (card) showPop(card);
}, true);
document.addEventListener('mouseleave', (ev) => { if (explainCard(ev)) hidePop(); }, true);
document.addEventListener('focus', (ev) => {
  const card = explainCard(ev);
  if (card) showPop(card);
}, true);
document.addEventListener('blur', (ev) => { if (explainCard(ev)) hidePop(); }, true);
// Escape closes it wherever the focus is — the way a reader expects to dismiss a hover card.
document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') hidePop(); });

// -- the sparkline hover ----------------------------------------------------

/** The reading marked on a quota sparkline: its svg, the spark's geometry and the index. */
let sparkMark: { svg: Payload; g: SparkGeom; k: number } | null = null;

/**
 * The spark an svg was drawn from, looked up in the view model by provider and window: the
 * markup carries no second copy of the readings, and a re-rendered section is found again
 * by the same two names.
 */
function sparkData(svg: Payload): SparkGeom | null {
  if (!vm || !svg || !svg.getAttribute) return null;
  const src = svg.getAttribute('data-src'), win = svg.getAttribute('data-win');
  const q = (vm.quotas || []).find((c: Payload) => !!c && c.source === src);
  const w = q ? (q.windows || []).find((x: Payload) => !!x && x.id === win) : null;
  return w ? sparkGeometry(w.spark) : null;
}

/** The index of the reading nearest to an x in viewBox units. */
function sparkNearest(pts: SparkPoint[], u: number): number {
  let best = 0;
  for (let k = 1; k < pts.length; k++) {
    if (Math.abs(pts[k].x - u) < Math.abs(pts[best].x - u)) best = k;
  }
  return best;
}

function sparkHide(): void {
  if (!sparkMark) return;
  const dot = sparkMark.svg.querySelector('path.hov');
  if (dot) dot.removeAttribute('d');
  const box = sparkMark.svg.parentNode;
  const pop = box && box.querySelector ? box.querySelector('.pop') : null;
  if (pop) pop.hidden = true;
  sparkMark = null;
}

/**
 * Marks one reading and shows its label under it. The label's anchor slides with the
 * reading — at the left edge the box starts there, at the right edge it ends there — so it
 * never leaves the card, whatever the panel's width. Any other explanation open on the page
 * closes: one hover card at a time, as everywhere else. 1.13 A2 rule 1: the box is kept left to right (`dir="ltr"`), so
 * `style.left` is the reading's x in either direction; the label, words, reads in the page's (pageDir) and its figures
 * are units of their own (setText).
 */
function sparkShow(svg: Payload, g: SparkGeom | null, k: number): void {
  if (!g || !g.pts.length) return;
  k = Math.max(0, Math.min(g.pts.length - 1, k));
  // The pointer moving within one reading's reach: nothing changes.
  if (sparkMark && sparkMark.svg === svg && sparkMark.k === k) return;
  if (sparkMark && sparkMark.svg !== svg) sparkHide();
  if (typeof hidePop === 'function') hidePop();
  const pt = g.pts[k];
  const dot = svg.querySelector('path.hov');
  if (dot) dot.setAttribute('d', 'M' + pt.x + ' ' + pt.y + 'h.01');
  const box = svg.parentNode;
  const pop = box && box.querySelector ? box.querySelector('.pop') : null;
  if (pop) {
    setText(pop, pt.label);
    const share = ((pt.x / g.W) * 100).toFixed(2);
    pop.style.left = share + '%';
    pop.style.transform = 'translateX(-' + share + '%)';
    pop.hidden = !pt.label;
  }
  sparkMark = { svg: svg, g: g, k: k };
}

function isSpark(el: Payload): boolean {
  return !!(el && el.classList && el.classList.contains('spark') && el.classList.contains('q'));
}

// The nearest reading by x follows the pointer; the geometry is computed once per spark and
// kept while the pointer stays on it.
document.addEventListener('mousemove', (ev) => {
  const svg = target(ev, 'svg.spark.q');
  if (!svg) return;
  const g = sparkMark && sparkMark.svg === svg ? sparkMark.g : sparkData(svg);
  if (!g) return;
  const box = svg.getBoundingClientRect ? svg.getBoundingClientRect() : null;
  if (!box || !(box.width > 0)) return;
  sparkShow(svg, g, sparkNearest(g.pts, ((ev.clientX - box.left) / box.width) * g.W));
});
document.addEventListener('mouseleave', (ev) => {
  if (sparkMark && ev.target === sparkMark.svg) sparkHide();
}, true);
// Reaching a spark by keyboard marks its newest reading; the arrow keys walk from there.
document.addEventListener('focus', (ev) => {
  if (!isSpark(ev.target)) return;
  const g = sparkData(ev.target);
  if (g) sparkShow(ev.target, g, g.pts.length - 1);
}, true);
document.addEventListener('blur', (ev) => {
  if (sparkMark && ev.target === sparkMark.svg) sparkHide();
}, true);
document.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') { sparkHide(); return; }
  if (!isSpark(ev.target)) return;
  const step = ev.key === 'ArrowLeft' ? -1 : ev.key === 'ArrowRight' ? 1 : 0;
  if (!step) return;
  ev.preventDefault();
  // After Escape the focus is still on the spark: the next arrow starts again from the
  // newest reading rather than doing nothing.
  // `own` is only ever true with a mark in hand; nothing between here and there clears it.
  const own = sparkMark && sparkMark.svg === ev.target;
  const g = own ? sparkMark!.g : sparkData(ev.target);
  if (g) sparkShow(ev.target, g, own ? sparkMark!.k + step : g.pts.length - 1);
});

// -- the agents' details panel: Escape --------------------------------------
//
// 1.6 N2: Escape anywhere in the Agents section closes an open details panel and puts the focus
// back on the row it stands under — unless a hover card or a sparkline's tip is open: the page's
// own Escape closes that first (the two listeners above), and only the next Escape the panel.
// Registered for the capture phase, so it sees whether one of them is open before their own
// listeners have closed it. The host's push that answers the message redraws the section
// without the panel, and the focus stays on the row across it (keepFocus / restoreFocus).
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape' || !vm || !agentPanelAt) return;
  if (openPop !== null || sparkMark !== null) return;
  const t = ev.target as Element | null;
  const sec = t && t.closest ? t.closest('[data-sec="agents"]') : null;
  const body = sec && sec.querySelector ? sec.querySelector('[data-body="agents"]') : null;
  // Only a panel on screen: not one inside a section the reader has folded away.
  const fold = sec ? sec.querySelector<HTMLDetailsElement>('details') : null;
  if (!body || !body.querySelector('.ag-details') || (fold && !fold.open)) return;
  const at = agentPanelAt;
  ev.preventDefault();
  // 1.6 L1: in the tree the row is its item's — the item takes the focus, as it takes it anywhere
  // in the tree; in the running list it is the row's own button.
  if (at.from === 'tree') {
    const li = agentItemByKey(body, at.key);
    if (li) li.focus();
  } else {
    restoreFocus(body, { act: 'agentSelect', key: at.key, list: at.from });
  }
  post({ type: 'agentSelect', key: null });
}, true);

// -- the agent tree: the keyboard -------------------------------------------
//
// 1.6 L1: WAI-ARIA's tree pattern. The tree is one stop of the Tab key; inside it the keys of
// agentKeyMove move the focus from item to item, open and close nodes, select them and take the
// "more" steps — through the very targets the mouse clicks (act), so a key asks the host for
// nothing a click would not. Only a key on the item itself, and without a modifier: in its details
// the Copy ID button keeps its own keys, and a key with Ctrl, Alt, Meta or Shift is not the tree's.
document.addEventListener('keydown', (ev) => {
  if (!vm || ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
  const li = ev.target as HTMLElement | null;
  if (!li || typeof li.getAttribute !== 'function' || li.getAttribute('role') !== 'treeitem' || typeof li.closest !== 'function') return;
  const tree = li.closest('.agtree');
  if (!tree) return;
  const all = Array.from(tree.querySelectorAll<HTMLElement>('li[role="treeitem"]'));
  const i = all.indexOf(li);
  if (i < 0) return;
  const move = agentKeyMove(all.map(agentKeyItem), i, ev.key);
  if (move === null) return;
  // Handled, whatever it does: an arrow never scrolls the page under the tree, Space neither.
  ev.preventDefault();
  if (typeof move.focus === 'number') {
    const to = all[move.focus];
    if (to && to !== li) to.focus();
    return;
  }
  const control = move.act ? agentControlOf(li, move.act) : null;
  if (control) act(control);
});
// The item that takes the focus is the tree's stop of the Tab key (agentRove) — the keyboard's
// and a click's alike: a click on a row focuses its item, the one element of it that can take it.
document.addEventListener('focusin', (ev) => {
  const li = agentItemOf(ev.target);
  if (li) agentRove(li);
});

// -- 1.10 A2, A5: the Prompts section's keys, double-click, fields and pointer -------------
//
// On an entry: Enter or Space opens its fields at once, Ctrl+Enter (⌘+Enter) sends it; on its send button
// Enter and Space are the button's own click. A key held down acts once (`repeat`). In the fields: Enter saves
// (Shift+Enter too — a prompt is one line), Escape cancels (in the delete question: back to the bar); an
// input method's Enter that ends a composition is the input method's.
document.addEventListener('keydown', (ev) => {
  if (!vm) return;
  const t = ev.target as Payload;
  if (!t || typeof t.closest !== 'function' || !t.dataset) return;
  const enter = ev.key === 'Enter', space = ev.key === ' ';
  if (t.dataset.act === 'promptEdit') {
    if (!enter && !space) return;
    // The page's own: the button makes no click of it.
    ev.preventDefault();
    if (ev.repeat) return;
    const id = t.dataset.id || '';
    if (enter && (ev.ctrlKey || ev.metaKey) && !ev.altKey) { promptSecondClickKey(id); return; }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    promptStopTimer();
    promptOpen(id, 'key');
    return;
  }
  if (t.dataset.act === 'promptSend') {
    // Held down, Enter would click the button again and again.
    if ((enter || space) && ev.repeat) ev.preventDefault();
    return;
  }
  if (!promptDraft || !t.closest('[data-body="prompts"] .pr-edit')) return;
  if (ev.key === 'Escape') {
    ev.preventDefault();
    if (promptDraft.confirming) promptConfirm(false); else promptClose(true);
    return;
  }
  if (enter && (t.dataset.role === 'prTitle' || t.dataset.role === 'prText')) {
    if (ev.isComposing || ev.keyCode === 229) return;
    ev.preventDefault();
    if (!ev.repeat) promptCommit('enter');
  }
});
/** Ctrl+Enter (⌘+Enter) on an entry: one send — never a second one from the same key held down. */
function promptSecondClickKey(id: string): void {
  promptStopTimer();
  promptPostSend(id);
}
// §3 A2 rule 3: the dblclick of a double-click on an entry (its second click sent already — nothing more); and on
// fields that the first click of the same double-click opened, less than PROMPT_DBLCLICK_GRACE_MS ago and unchanged,
// the send the reader meant: the fields close without a save. Anywhere else in the fields it is the browser's.
document.addEventListener('dblclick', (ev) => {
  if (!vm) return;
  const t = ev.target as Payload;
  if (!t || typeof t.closest !== 'function') return;
  const main = t.closest('[data-act="promptEdit"]');
  if (main && main.dataset) { promptSecondClick(main.dataset.id || ''); return; }
  const d = promptDraft;
  if (!d || d.id === null || !t.closest('[data-body="prompts"] .pr-edit')) return;
  promptRead(d, promptBody());
  if (!promptInGrace(d) || promptChanged(d)) return;
  const id = d.id;
  promptSeries = { id: id, sent: true };
  promptClose(true);
  promptPostSend(id);
});
// §3 A2 rule 5: leaving the fields — the focus goes outside their group — saves, unless nothing changed or the
// page's check fails. Not while the page writes the section itself.
document.addEventListener('focusout', (ev) => {
  if (promptWriting || !promptDraft) return;
  const t = ev.target as Payload;
  const group = t && typeof t.closest === 'function' ? t.closest('[data-body="prompts"] .pr-edit') : null;
  if (!group) return;
  const to = (ev as FocusEvent).relatedTarget as Payload;
  if (to && typeof to.closest === 'function' && to.closest('.pr-edit') === group) return;
  promptCommit('leave');
});
// The fields' values as the reader types them; the counter follows the text; the page's reason goes with a change.
document.addEventListener('input', (ev) => {
  const d = promptDraft;
  const t = ev.target as Payload;
  if (!d || !t || !t.dataset || (t.dataset.role !== 'prTitle' && t.dataset.role !== 'prText')) return;
  if (t.dataset.role === 'prTitle') d.title = String(t.value);
  else d.text = String(t.value);
  const scope = typeof t.closest === 'function' ? t.closest('.pr-edit') : null;
  const count = scope ? scope.querySelector('.pr-count') : null;
  if (count) setText(count, promptCount(d.text.length));
  if (d.error) {
    d.error = '';
    const err = scope ? scope.querySelector('.pr-err') : null;
    if (err) err.textContent = '';
  }
});
// A pointer pressed and released: while it is down the section is not drawn again — its click has to land on
// the element it was pressed on.
// 2.1.1 audit A5-7: a press counts only inside the Prompts section — the one whose redraw it holds back —, and a press
// released outside the webview's frame (its scrollbar dragged, a selection carried over the editor), which delivers no
// pointerup here, ends when the window loses the focus or the next move arrives with no button down: until then the
// Prompts section stopped redrawing until the next click anywhere in the page.
document.addEventListener('pointerdown', (ev) => {
  const t = ev && (ev.target as Payload);
  if (t && typeof t.closest === 'function' && t.closest('[data-body="prompts"]')) promptPointer = true;
}, true);
document.addEventListener('pointerup', () => { promptPointerUp(); }, true);
document.addEventListener('pointercancel', () => { promptPointerUp(); }, true);
document.addEventListener('pointermove', (ev) => { if (promptPointer && ev && ev.buttons === 0) promptPointerUp(); }, true);
window.addEventListener('blur', () => { if (promptPointer) promptPointerUp(); });

// Dragging the sidebar wider is exactly the case where more labels fit than did before.
window.addEventListener('resize', () => { if (vm) applyFits(); });
// 1.8 L-6: opening a section runs every fit again — the chart's labels, its bands (1.7 P7b), a table's
// scroll hint, the agent rows' names and figures (1.6 N6), the guide lines' gap at a details panel —
// to the room it has now: one listener, every fit. VS Code 1.138 (Chromium 148) lays out a closed
// <details> when a script measures it, so a render has already fitted a folded section to its width
// (the harness's chartclosed pages); the listener is a robustness rule, for an engine that lays out
// nothing of a closed <details> (Chromium before 131; the chartclosedlegacy pages emulate one), where
// a section opened after its render would keep what was fitted with no width and no height at all.
// The toggle event does not bubble: the capture phase.
// 2.1.2 C2 (audit A5-6): only a toggle that changed a section since the last fit — not the one the browser queues for each
// section a render created open, which that render's own fit has fitted already.
document.addEventListener('toggle', (ev) => { if (vm && toggleChangedFit(ev)) applyFits(); }, true);

/**
 * 1.10 P5 (Review 1b F7): the sections this page has drawn — each `<section>` whose body holds at least one
 * element, in page order —, for the acknowledgement of a whole render. Not `vm.sections`: a key the page draws
 * nothing for is not on it.
 */
function drawnSections(): string[] {
  const out: string[] = [];
  document.querySelectorAll<HTMLElement>('#root > section[data-sec]').forEach((sec) => {
    const key = sec.dataset ? sec.dataset.sec : undefined;
    const body = typeof sec.querySelector === 'function' ? sec.querySelector('[data-body]') : null;
    if (typeof key === 'string' && body && body.firstElementChild) out.push(key);
  });
  return out;
}

window.addEventListener('message', (ev) => {
  // Only the host drives the page. Measured in a real window: VS Code delivers the host's
  // messages with the page's own `vscode-webview://…` origin — from a frame that is neither
  // the parent nor the top, so the origin is the one thing to check. An event the page
  // dispatches to itself (a test harness) has an empty origin. Anything else is ignored,
  // whatever it says; the smoke test waits for the acknowledgement below, so a rule that
  // shut the host out would fail there before it shipped.
  if (ev.origin !== '' && ev.origin !== window.origin) return;
  const msg = ev.data;
  if (!msg) return;
  if (msg.type === 'data') {
    // 1.9 A3.4: the words of a language switch, checked, before the page is drawn in them; a push
    // without them (every other one) changes nothing of the page's words.
    const switched = msg.words !== undefined;
    if (switched) applyWords(msg.words);
    // 1.9 P19 (§7c decision b): where the focus is before the switch rewrites the page — put back after it.
    const back = switched && !focusLanguageAfterRender ? focusBeforeWords() : null;
    vm = msg.payload;
    // 1.9 A3.6: a whole render closes the language list.
    langOpen = false;
    // 1.10 A2 rules 5, 9: what the push means for open prompt fields (closed, or kept open), before it is drawn.
    promptPush();
    renderAll();
    if (focusLanguageAfterRender) {
      focusLanguageAfterRender = false;
      const btn = document.querySelector<HTMLElement>('[data-sec="provider"] .lng-btn');
      if (btn) btn.focus();
    } else if (back && !promptRefocused) {
      // 1.10 A2 rule 9: the focus that was in the open prompt fields is back in them already.
      focusAfterWords(back);
    }
    // The acknowledgement the smoke test waits for: the page was built from a payload that
    // arrived, so the whole channel — host, frame, origin rule, renderer — is proven live.
    // 1.10 P5 (Review 1b F7): and which sections it drew — a section the page has no renderer for, or
    // that it left out, is not among them, whatever `vm.sections` lists.
    post({ type: 'rendered', sections: vm && Array.isArray(vm.sections) ? vm.sections.length : 0, drawn: drawnSections() });
    startLive();
    return;
  }
  if (msg.type === 'section' && vm) {
    Object.assign(vm, msg.payload);
    if (msg.key === 'prompts') {
      promptPush();
      // A pointer is pressed: its click has to find the element it was pressed on (promptPointerUp draws).
      promptDraw();
      return;
    }
    renderSection(msg.key);
  }
});

// 2.1.1 audit A5-4: the page says it has started — its listeners are registered — and the host answers a start it did not
// write the document for (VS Code reloaded the webview, its process restarted) with the whole page; until then such a
// document stayed on "Loading…" and dropped every fragment.
post({ type: 'ready' });
