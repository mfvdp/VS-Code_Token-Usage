// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * 2.1 §3 G (R-LEAD-210-section-fields-closure): every section renderer of the page reads only what its fragment carries.
 *
 * The host posts a changed section as a fragment of the view model — `SECTION_FIELDS[key]`, in the map's key order — and
 * the page assigns each fragment and redraws that section on arrival (`src/webview/main.ts`, the 'section' message). A
 * renderer that reads a field its own fragment does not carry draws whatever the page held before, until the fragment that
 * carries the field arrives or a whole push comes: 2.0 shipped three such holes (the quota invitation reading `provider`,
 * F-RW-200-1, `49e7be7`; the cost words reading `pricing` and the folded projects line reading `projectFilter`,
 * `6077bf4`). This file derives, by a static scan of the page's source, the fields each renderer reads — through every
 * helper it calls, transitively — and fails when `SECTION_FIELDS` does not list one. Its dynamic twin, a replay of eight
 * host-side changes through the real provider against a whole render (§3 G6), is in test/dashboard.test.ts beside
 * `fragmentPage()`.
 *
 * The scanner (§3 G1 rules 2–6): comments removed and every string's and regular expression's contents emptied, so a word
 * in a sentence or a `data-act="…"` is never read as a call; the top-level functions (`function` declarations and the
 * `const name = (…) =>` arrows) with their bodies by brace matching; the edges of a function are the top-level names it
 * calls or passes as a value, unless it declares that name itself (a local or a parameter shadows it); its reads are
 * `vm.<field>`, `vm.ui.<field>`, a bare `vm.ui`, and `<x>.<field>` through an alias made exactly `const <x> = vm.ui` or
 * `= vm.ui || {}`. A template literal stops the scan with its line — the guard grows, it never goes blind.
 *
 * What the scan sees, forbids and cannot see (2.1 fix pass 2, the verify pass's gap 2): it sees those reads through every
 * call and every function passed as a value; it forbids every other way of taking a field from the model — a computed
 * read `vm[…]`, an optional read `vm?.…`, a destructuring `{ … } = vm`, an alias `= vm`, the model passed to a function
 * `VM_ARGUMENT_STOPS` does not list, the model as a value any other way (`unseenForms`) —; it cannot see a call through a
 * function stored in an object or a call a block-level declaration hides from its name, which the dynamic twin catches
 * only when one of its eight scenarios changes the field read (R-VR-210-guard-blind-spots).
 *
 * Bound (2.1 §0b.10): the two sources are read once, as strings, when the file loads; the scan is string work — no DOM, no
 * build, no child process; the closures are walks over at most the page's 250 functions.
 */

import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { PROJECT_FILTER_IGNORED } from '../src/viewModel'

const ROOT = join(__dirname, '..')
const readSource = (name: string): string => readFileSync(join(ROOT, name), 'utf8').replace(/\r\n/g, '\n')
const MAIN_TS = readSource('src/webview/main.ts')
const DASHBOARD_TS = readSource('src/dashboard.ts')

/**
 * `dashboard.ts` imports `vscode`, which the test bundle marks external; the module is required lazily behind the stub the
 * dashboard test uses (test/dashboard.test.ts loadDashboard).
 */
function loadDashboard(): typeof import('../src/dashboard') {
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
  return require('../src/dashboard')
}

// ---------------------------------------------------------------------------
// The scanner
// ---------------------------------------------------------------------------

/** After one of these characters (or one of the words below) a `/` opens a regular expression, not a division. */
const REGEX_AFTER = '(,=:[!&|?{};+-*%<>~^'
const REGEX_AFTER_WORDS = new Set(['return', 'typeof', 'case', 'void', 'in', 'of', 'delete', 'throw', 'new', 'else', 'do'])

/**
 * §3 G1 rule 2: the source with its comments removed and the contents of every string literal and regular expression
 * emptied — the quotes and the slashes kept, every line where it was (a block comment's newlines stay), so a line number
 * of the result is the source's. `keepStrings` keeps the strings whole (the one place the scanner reads string contents:
 * the tables of names, §3 G1 rule 5). A template literal fails the scan with its line — but in the host's source, read for its
 * tables only (`templates: 'keep'`).
 */
function normalise(src: string, file: string, keepStrings = false, templates: 'fail' | 'keep' = 'fail'): string {
  const out: string[] = []
  let line = 1
  let last = ''
  const push = (s: string): void => {
    out.push(s)
    const t = s.trimEnd()
    if (t) last = t
    else if (s.length && !/\s/.test(s)) last = s
  }
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '/' && src[i + 1] === '/') {
      const j = src.indexOf('\n', i)
      i = j < 0 ? src.length : j
      continue
    }
    if (c === '/' && src[i + 1] === '*') {
      const j = src.indexOf('*/', i + 2)
      const end = j < 0 ? src.length : j + 2
      const gap = src.slice(i, end).replace(/[^\n]/g, '')
      line += gap.length
      out.push(gap.length ? gap : ' ')
      i = end
      continue
    }
    if (c === '`' && templates === 'keep') {
      // The host's source (types such as `ui.${…}`), read for its tables of names only: kept whole to its closing backtick.
      let j = i + 1
      while (j < src.length && src[j] !== '`') j += src[j] === '\\' ? 2 : 1
      const literal = src.slice(i, j + 1)
      line += literal.split('\n').length - 1
      push(literal)
      i = j + 1
      continue
    }
    if (c === '`') {
      throw new Error(`the scanner cannot read a template literal at ${file}:${line} — teach it, or write the string with quotes`)
    }
    if (c === "'" || c === '"') {
      let j = i + 1
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\') j++
        else if (src[j] === '\n') throw new Error(`the scanner found an unterminated string at ${file}:${line}`)
        j++
      }
      push(keepStrings ? src.slice(i, j + 1) : c + c)
      i = j + 1
      continue
    }
    if (c === '/') {
      const word = /([A-Za-z_$][\w$]*)$/.exec(last)?.[1]
      const tail = last.slice(-1)
      if (last === '' || REGEX_AFTER.includes(tail) || (word !== undefined && REGEX_AFTER_WORDS.has(word))) {
        let j = i + 1
        let inClass = false
        for (; j < src.length; j++) {
          const ch = src[j]
          if (ch === '\\') { j++; continue }
          if (ch === '\n') throw new Error(`the scanner found an unterminated regular expression at ${file}:${line}`)
          if (inClass) { if (ch === ']') inClass = false } else if (ch === '[') inClass = true
          else if (ch === '/') break
        }
        j++
        while (j < src.length && /[a-z]/.test(src[j])) j++
        push(keepStrings ? src.slice(i, j) : '/ /')
        i = j
        continue
      }
    }
    if (c === '\n') line++
    push(c)
    i++
  }
  return out.join('')
}

/** The index of the bracket that closes the one at `at`. */
function matchClose(s: string, at: number, open: string, close: string): number {
  let depth = 0
  for (let k = at; k < s.length; k++) {
    if (s[k] === open) depth++
    else if (s[k] === close && --depth === 0) return k
  }
  throw new Error(`the scanner found no ${close} for the ${open} at offset ${at}`)
}

interface PageFunction { name: string; line: number; params: string; body: string }

interface Scan {
  /** Every top-level function of the page, by name. */
  functions: Map<string, PageFunction>
  /** The top-level names a function calls or passes as a value, those it shadows left out (§3 G1 rule 4). */
  calls: (fn: string) => Set<string>
  /** The view-model fields a function's own body reads (§3 G1 rule 6): `f`, `ui.g`, or `ui` for a bare `vm.ui`. */
  reads: (fn: string) => Set<string>
}

const IDENT = '[A-Za-z_$][\\w$]*'

/** The names a function declares itself: its parameters, its `const`/`let`/`var`s (destructured ones too), its inner functions. */
function declaredIn(f: PageFunction): Set<string> {
  const own = new Set<string>()
  for (const m of f.params.matchAll(new RegExp(`(${IDENT})\\s*(?=[:,)=?]|$)`, 'g'))) own.add(m[1])
  for (const m of f.body.matchAll(new RegExp(`\\b(?:const|let|var)\\s+(${IDENT})`, 'g'))) own.add(m[1])
  for (const m of f.body.matchAll(/\b(?:const|let|var)\s+[{[]([^}\]=]*)[}\]]/g)) {
    for (const x of m[1].matchAll(new RegExp(`(${IDENT})\\s*(?=[,}\\]]|$)`, 'g'))) own.add(x[1])
  }
  for (const m of f.body.matchAll(new RegExp(`\\bfunction\\s+(${IDENT})`, 'g'))) own.add(m[1])
  return own
}

/** §3 G1 rules 2–6 over a page's source. */
function scanPage(src: string, file = 'main.ts'): Scan {
  const s = normalise(src, file)
  const lineAt = (at: number): number => s.slice(0, at).split('\n').length
  const functions = new Map<string, PageFunction>()
  // §3 G1 rule 3: `function <name>(` and `async function <name>(` at column 0 (a type parameter list allowed) — the body
  // is the first `{` after the parameter list that does not open a return type's object literal.
  for (const m of s.matchAll(/^(?:async )?function ([A-Za-z_$][\w$]*)\s*(?:<[^>(]*>)?\(/gm)) {
    const open = (m.index as number) + m[0].length - 1
    const close = matchClose(s, open, '(', ')')
    let angle = 0
    let start = -1
    for (let k = close + 1; k < s.length && start < 0; k++) {
      const ch = s[k]
      if (ch === '<') angle++
      else if (ch === '>' && s[k - 1] !== '=') angle--
      else if (ch === '{') {
        let p = k - 1
        while (p > close && /\s/.test(s[p])) p--
        if (angle === 0 && !':|&<,('.includes(s[p])) start = k
        else k = matchClose(s, k, '{', '}')
      }
    }
    assert.ok(start > 0, `the scanner found no body for ${m[1]} at ${file}:${lineAt(m.index as number)}`)
    functions.set(m[1], { name: m[1], line: lineAt(m.index as number), params: s.slice(open + 1, close), body: s.slice(start, matchClose(s, start, '{', '}') + 1) })
  }
  // … and `const <name> = (…) =>` / `const <name> = <param> =>` at column 0 — a body without braces runs to its `;`.
  for (const m of s.matchAll(/^const ([A-Za-z_$][\w$]*) = (\([^)]*\)|[A-Za-z_$][\w$]*)(?:\s*:\s*[^=;]+?)?\s*=>/gm)) {
    const after = (m.index as number) + m[0].length
    let k = after
    while (/\s/.test(s[k])) k++
    const end = s[k] === '{' ? matchClose(s, k, '{', '}') + 1 : s.indexOf(';', after)
    functions.set(m[1], { name: m[1], line: lineAt(m.index as number), params: m[2].replace(/^\(|\)$/g, ''), body: s.slice(after, end) })
  }
  const names = new Set(functions.keys())
  const calls = new Map<string, Set<string>>()
  const reads = new Map<string, Set<string>>()
  for (const [name, f] of functions) {
    const own = declaredIn(f)
    const out = new Set<string>()
    const edge = (g: string): void => { if (names.has(g) && !own.has(g) && g !== name) out.add(g) }
    // A call `g(` — not a method `.g(` —, and a function passed as a value: `(g)`, `(g,`, `, g)`, `, g,`.
    for (const m of f.body.matchAll(new RegExp(`(?<![.\\w$])(${IDENT})\\s*\\(`, 'g'))) edge(m[1])
    for (const m of f.body.matchAll(new RegExp(`[(,]\\s*(${IDENT})\\s*(?=[),])`, 'g'))) edge(m[1])
    calls.set(name, out)
    const r = new Set<string>()
    // An alias of the UI state, made exactly `const|let <x> = vm.ui;` or `= vm.ui || {};` — its source is no bare read.
    const aliases: string[] = []
    let body = f.body
    for (const m of f.body.matchAll(new RegExp(`\\b(?:const|let)\\s+(${IDENT})\\s*=\\s*vm\\.ui\\s*(?:\\|\\|\\s*\\{\\s*\\})?\\s*;`, 'g'))) {
      aliases.push(m[1])
      body = body.replace(m[0], ';')
    }
    for (const m of body.matchAll(new RegExp(`(?<![.\\w$])vm\\.(${IDENT})(?:\\.(${IDENT}))?`, 'g'))) {
      r.add(m[1] !== 'ui' ? m[1] : m[2] ? 'ui.' + m[2] : 'ui')
    }
    for (const a of aliases) {
      for (const m of body.matchAll(new RegExp(`(?<![.\\w$])${a.replace(/\$/g, '\\$')}\\.(${IDENT})`, 'g'))) r.add('ui.' + m[1])
    }
    reads.set(name, r)
  }
  return {
    functions,
    calls: (fn) => calls.get(fn) ?? new Set(),
    reads: (fn) => reads.get(fn) ?? new Set(),
  }
}

/**
 * Every function reachable from `roots` along the scan's edges, not entering `stop`; each with its chain from a root —
 * a shortest one (breadth first), as a failure line names it.
 */
function closureOf(roots: readonly string[], stop: ReadonlySet<string>, scan: Scan = PAGE): Map<string, string[]> {
  const seen = new Map<string, string[]>()
  const queue: string[][] = roots.map((r) => [r])
  while (queue.length) {
    const chain = queue.shift() as string[]
    const f = chain[chain.length - 1]
    if (seen.has(f)) continue
    seen.set(f, chain)
    for (const g of scan.calls(f)) if (!seen.has(g) && !stop.has(g)) queue.push([...chain, g])
  }
  return seen
}

/** The reads of a closure: each field with the function that reads it by the shortest chain, and every other one that does. */
function readsOf(closure: Map<string, string[]>, scan: Scan = PAGE): Map<string, { chain: string[]; also: string[] }> {
  const out = new Map<string, { chain: string[]; also: string[] }>()
  for (const [fn, chain] of closure) {
    for (const r of scan.reads(fn)) {
      const hit = out.get(r)
      if (!hit) out.set(r, { chain, also: [] })
      else hit.also.push(fn)
    }
  }
  return out
}

/**
 * 2.1 fix pass 2 (the verify pass's gap 2; Review 1 F5 (a)–(c)): where a function passes the whole model on, and to which
 * argument — a row per call the page makes, each with why the callee reads no field of it, checked: a row no call matches
 * any more fails ("no longer needed"). Measured at `2986aa1`: one call passes `vm` itself, the 'message' listener's
 * `Object.assign(vm, msg.payload)` — the page's one writer of a fragment; every other bare `vm` of the page is a test
 * (`!vm`, `vm &&`, `vm ?`, `if (vm)`), the declaration or the 'data' message's assignment.
 */
const VM_ARGUMENT_STOPS: ReadonlyArray<{ callee: string; index: number; where: string; reason: string }> = [
  {
    callee: 'Object.assign', index: 0, where: "the 'message' listener",
    reason: "the 'section' message writes the fragment into the model — the page's one writer of it, no read of a field",
  },
]

/** The comparisons — a `vm` beside one is tested, not read. */
const COMPARE = ['===', '!==', '==', '!=']

/** The words before a `(` that open no call: a condition, a loop's head, a grouping after a keyword. */
const NOT_A_CALL = new Set(['if', 'while', 'for', 'switch', 'return', 'typeof', 'catch', 'in', 'of', 'case', 'void', 'delete', 'throw', 'new', 'await', ''])

/**
 * 2.1 fix pass 2 (the verify pass's gap 2): the rule "the forms the scanner cannot see are not written". Over the page's
 * source as the scanner reads it (comments removed, strings emptied — §3 G1 rule 2), every `vm` and every `vm.ui` not
 * followed by a member read the scan sees (`vm.<f>`, `vm.ui.<g>`) must be one of the forms that read no field: a test
 * (`!vm`, `vm &&`, `vm ? … : …`, the whole condition of an `if`/`while`), the declaration, an assignment to it, the one
 * UI alias of §3 G1 rule 6 (`const|let <x> = vm.ui;` or `= vm.ui || {};`), or an argument `VM_ARGUMENT_STOPS` lists.
 * Anything else fails with a line naming the function (or the listener) and the form — a computed read `vm[…]`, an
 * optional read `vm?.…`, a read split from `vm` by a space, a destructuring `{ … } = vm`, an alias `= vm`, the model
 * passed to an unlisted function, or the model as a value any other way (`return vm`, `{ m: vm }`, `x || vm`).
 */
function unseenForms(src: string, file = 'main.ts'): { failures: string[]; stopsUsed: Set<number>; tokens: number } {
  const s = normalise(src, file)
  const lines = s.split('\n')
  const named = normalise(src, file, true).split('\n')
  const lineAt = (at: number): number => s.slice(0, at).split('\n').length
  // The top-level statement a line belongs to: the nearest line above it that starts at column 0 with a word (the page's
  // top-level statements all do — §3 G1 rule 3 relies on the same).
  const whereAt = (line: number): string => {
    for (let k = line - 1; k >= 0; k--) {
      if (!/^[A-Za-z]/.test(lines[k])) continue
      const fn = /^(?:async )?function ([A-Za-z_$][\w$]*)/.exec(lines[k])?.[1]
      if (fn) return fn
      const decl = /^(?:const|let|var) ([A-Za-z_$][\w$]*)/.exec(lines[k])?.[1]
      if (decl) return /^const [A-Za-z_$][\w$]* = (?:\([^)]*\)|[A-Za-z_$][\w$]*)(?:\s*:\s*[^=;]+?)?\s*=>/.test(lines[k]) ? decl : `the top-level ${decl}`
      const type = /^(?:document|window)\.addEventListener\('([a-z]+)'/.exec(named[k])?.[1]
      if (type) return `the '${type}' listener at ${file}:${k + 1}`
      return `the top-level statement at ${file}:${k + 1}`
    }
    return 'the top level'
  }
  // The innermost bracket open around `at`: its index and its character.
  const openAround = (at: number): { open: number; ch: string } => {
    const depth: Record<string, number> = { '(': 0, '[': 0, '{': 0 }
    const closes: Record<string, string> = { ')': '(', ']': '[', '}': '{' }
    for (let k = at - 1; k >= 0; k--) {
      const ch = s[k]
      if (ch in closes) depth[closes[ch]]++
      else if (ch in depth) {
        if (depth[ch] === 0) return { open: k, ch }
        depth[ch]--
      }
    }
    return { open: -1, ch: '' }
  }
  const failures: string[] = []
  const stopsUsed = new Set<number>()
  let tokens = 0
  for (const m of s.matchAll(/(?<![.\w$])vm(\.ui)?(?![\w$])/g)) {
    const at = m.index as number
    const end = at + m[0].length
    if (s[end] === '.') continue // vm.<f>, vm.ui.<g>: a read the scan sees
    tokens++
    const what = m[0]
    const before = s.slice(0, at).replace(/\s+$/, '')
    const after = s.slice(end)
    const prev = /[\w$]$/.test(before)
      ? (/([\w$]+)$/.exec(before) as RegExpExecArray)[1]
      : /(=>|&&|\|\||\?\?|===|!==|==|!=|<=|>=|\.\.\.|[^\w\s$])$/.exec(before)?.[1] ?? ''
    const next = /^\s*(\?\.\[|\?\.|\?\?|&&|\|\||===|!==|==|=>|[^\w\s$]|$)/.exec(after)?.[1] ?? ''
    const line = lineAt(at)
    const where = whereAt(line)
    let form: string | null = null
    if (next === '[' || next === '?.[') form = `a computed read of the view model (${what}[…])`
    else if (next === '?.') form = `an optional read of the view model (${what}?.…)`
    else if (next === '.') form = `a read split from ${what} by a space or a line break (${what} .…)`
    else if (!m[1] && /^(?:let|var|const)$/.test(prev)) form = null // the declaration (§3 G1 rule 2: no function declares one)
    else if (next === '=') form = null // an assignment to it — a write, no read
    else if (prev === '!' || next === '&&' || next === '?' || COMPARE.includes(next) || COMPARE.includes(prev)) {
      form = null // a test: !vm, vm && …, vm ? … : …, vm === null — `const p = vm && vm.f` too (null or the field)
    } else if (prev === '=') {
      const legalUiAlias = m[1] !== undefined && new RegExp(`\\b(?:const|let)\\s+${IDENT}\\s*=$`).test(before)
        && /^\s*(?:\|\|\s*\{\s*\})?\s*;/.test(after)
      if (legalUiAlias) form = null
      else if (/(?:\b(?:const|let|var)\s+|[;{}(,]\s*|^\s*)[{[][^;=]*[}\]]\s*=$/.test(before)) form = `a destructuring of the view model ({ … } = ${what})`
      else form = `an alias of the whole model (= ${what})`
    } else {
      const { open, ch } = openAround(at)
      const callee = ch === '(' ? /([\w$.]*)\s*$/.exec(s.slice(0, open))?.[1] ?? '' : null
      if (callee !== null && /^(?:if|while)$/.test(callee) && ['(', '&&', '||'].includes(prev) && [')', '&&', '||'].includes(next)) {
        form = null // the condition of an if or a while
      } else if (callee !== null && !NOT_A_CALL.has(callee) && ['(', ','].includes(prev) && [')', ','].includes(next)) {
        let index = 0
        let depth = 0
        for (let k = open + 1; k < at; k++) {
          if ('([{'.includes(s[k])) depth++
          else if (')]}'.includes(s[k])) depth--
          else if (s[k] === ',' && depth === 0) index++
        }
        const row = VM_ARGUMENT_STOPS.findIndex((r) => !m[1] && r.callee === callee && r.index === index && where.startsWith(r.where))
        if (row >= 0) { stopsUsed.add(row); form = null }
        else form = `the whole model passed to ${callee}() as its argument ${index + 1}, which no row of VM_ARGUMENT_STOPS lists`
      } else {
        form = `the whole model as a value (${prev} ${what} ${next})`
      }
    }
    if (form) {
      failures.push(`${where}: ${form} at ${file}:${line} — the static scan reads vm.<field> and vm.ui.<field> only, so it cannot`
        + ' see which field this takes; write the read as vm.<field>')
    }
  }
  return { failures, stopsUsed, tokens }
}

// ---------------------------------------------------------------------------
// The page and the host, as their sources say
// ---------------------------------------------------------------------------

const PAGE = scanPage(MAIN_TS)
/** The page's source without its comments, its strings kept — for the tables of names. */
const MAIN_NAMES = normalise(MAIN_TS, 'main.ts', true)
const DASHBOARD_NAMES = normalise(DASHBOARD_TS, 'dashboard.ts', true, 'keep')

/** The quoted names of the array literal a declaration in `src` opens with `[`. */
function listIn(src: string, decl: RegExp, what: string): string[] {
  const m = decl.exec(src)
  assert.ok(m, `the source has no ${what}`)
  const open = (m.index as number) + m[0].length - 1
  assert.equal(src[open], '[', what)
  return [...src.slice(open, matchClose(src, open, '[', ']')).matchAll(/'([^']*)'/g)].map((x) => x[1])
}

/** `SECTION_FIELDS` as src/dashboard.ts writes it — the map the built module is checked against (§3 G1 rule 1). */
function sectionFieldsText(): Record<string, string[]> {
  const m = /^export const SECTION_FIELDS: [^=]+= \{/m.exec(DASHBOARD_NAMES)
  assert.ok(m, 'src/dashboard.ts has no SECTION_FIELDS')
  const open = (m.index as number) + m[0].length - 1
  const block = DASHBOARD_NAMES.slice(open + 1, matchClose(DASHBOARD_NAMES, open, '{', '}'))
  const out: Record<string, string[]> = {}
  for (const e of block.matchAll(/([A-Za-z]+): \[([^\]]*)\]/g)) out[e[1]] = [...e[2].matchAll(/'([^']*)'/g)].map((x) => x[1])
  return out
}

const CHROME_SECTIONS = listIn(DASHBOARD_NAMES, /^const CHROME_SECTIONS = \[/m, 'CHROME_SECTIONS')
const CLAUDE_ONLY_KEYS = listIn(DASHBOARD_NAMES, /^const CLAUDE_ONLY_KEYS: readonly string\[\] = \[/m, 'CLAUDE_ONLY_KEYS')
const LAYOUT_FIELDS = listIn(DASHBOARD_NAMES, /^const LAYOUT_FIELDS: SectionField\[\] = \[/m, 'LAYOUT_FIELDS')
const HOST_ONLY_TEXT = listIn(DASHBOARD_NAMES, /^export const HOST_ONLY_FIELDS = \[/m, 'HOST_ONLY_FIELDS')
const CLAUDE_ONLY_SECTIONS = listIn(MAIN_NAMES, /^const CLAUDE_ONLY_SECTIONS = \[/m, 'CLAUDE_ONLY_SECTIONS')

/** §3 G1 rule 5: `RENDER`'s pairs, from the text with its strings (main.ts `const RENDER = new Map(…)`). */
function renderPairs(): Array<[string, string]> {
  const m = /^const RENDER = new Map<.*>\(\[/m.exec(MAIN_NAMES)
  assert.ok(m, 'main.ts has no RENDER map')
  const open = (m.index as number) + m[0].length - 1
  return [...MAIN_NAMES.slice(open, matchClose(MAIN_NAMES, open, '[', ']')).matchAll(/\['([A-Za-z]+)', ([A-Za-z_$][\w$]*)\]/g)].map((x) => [x[1], x[2]])
}
/** … and `renderer()`'s switch: `case '<key>': return <fn>;`. */
function rendererPairs(): Array<[string, string]> {
  const f = /^function renderer\(key: string\)[^{]*\{/m.exec(MAIN_NAMES)
  assert.ok(f, 'main.ts has no renderer()')
  const open = (f.index as number) + f[0].length - 1
  return [...MAIN_NAMES.slice(open, matchClose(MAIN_NAMES, open, '{', '}')).matchAll(/case '([A-Za-z]+)': return ([A-Za-z_$][\w$]*);/g)].map((x) => [x[1], x[2]])
}
const RENDER = new Map(renderPairs())

/** The 'section' message's own path for the prompts section (main.ts: `promptPush()` and `promptDraw()` instead). */
const PROMPT_PATH = ['promptPush', 'promptDraw']

/** The roots of a section's closure: its renderer, and for the prompts section the message's own path. */
function rootsOf(key: string): string[] {
  const fn = RENDER.get(key)
  assert.ok(fn, `RENDER has no renderer for ${key}`)
  return key === 'prompts' ? [fn, ...PROMPT_PATH] : [fn]
}

/**
 * §3 G1 rule 5: the fragment path's shared wrappers — not followed from a renderer; their reads hold for every section at
 * once and are G2's.
 */
const WRAPPERS = ['renderSection', 'renderAll', 'bodyHtml', 'sectionHtml', 'placeSection', 'filterNote', 'markProvider',
  'leftOut', 'collapsed', 'gear', 'titleOf'] as const
const WRAPPER_SET: ReadonlySet<string> = new Set(WRAPPERS)

/** A section's closure: every function its renderer reaches, the wrappers not entered. */
function sectionClosure(key: string, scan: Scan = PAGE): Map<string, string[]> {
  return closureOf(rootsOf(key), WRAPPER_SET, scan)
}

/**
 * §3 G1 rule 8 (§7a Q12): the reads a section makes that its fragment does not carry, each with its reason and a condition
 * this file checks. A row whose read no longer occurs fails ("no longer needed"), one whose condition fails fails.
 */
const ALLOWED_UNLISTED: ReadonlyArray<{ key: string; field: string; reason: string; fn: string; never: RegExp; listIt: string }> = [
  {
    key: 'tools', field: 'pricing', fn: 'sTools', never: /\bw\.cost\b/,
    reason: 'columnWords() for its share word only — the section draws no cost word (2.0 fix pass rw 2)',
    listIt: "sTools now draws w.cost — list 'pricing' in SECTION_FIELDS.tools",
  },
  {
    key: 'sessions', field: 'pricing', fn: 'sSessions', never: /\bw\.cost\b/,
    reason: 'columnWords() for its usage and request words only — no cost word (2.0 fix pass rw 2)',
    listIt: "sSessions now draws w.cost — list 'pricing' in SECTION_FIELDS.sessions",
  },
]

/** Whether `fields` carries the read `r` (§3 G1 rule 7): a field by itself; `ui.g` by `ui` or `ui.g`; a bare `ui` by any. */
function carries(fields: readonly string[], r: string): boolean {
  if (fields.includes(r)) return true
  if (r.startsWith('ui.')) return fields.includes('ui')
  if (r === 'ui') return fields.some((f) => f === 'ui' || f.startsWith('ui.'))
  return false
}

/** §3 G1 rule 7: one failure line per section and read its fragment does not carry, the allow-list applied. */
function checkSectionFields(map: Readonly<Record<string, readonly string[]>>, scan: Scan = PAGE): { failures: string[]; allowed: Set<number> } {
  const failures: string[] = []
  const allowed = new Set<number>()
  for (const key of Object.keys(map)) {
    const fields = map[key]
    for (const [r, { chain }] of readsOf(sectionClosure(key, scan), scan)) {
      if (LAYOUT_FIELDS.includes(r) || carries(fields, r)) continue
      const row = ALLOWED_UNLISTED.findIndex((a) => a.key === key && a.field === r)
      if (row >= 0) { allowed.add(row); continue }
      const fn = chain[chain.length - 1]
      failures.push(`${key}: reads vm.${r} in ${fn} (via ${chain.join(' → ')}) but SECTION_FIELDS.${key} does not list it`
        + ' — its fragment would arrive without it and draw the old value until a whole push (the F-RW-200-1 class)')
    }
  }
  return { failures, allowed }
}

/**
 * §3 G1 rule 10: the page's top-level listeners other than the host's 'message' — the click handler `act()` and every
 * function they call — read the state at the event and draw no section; the bodies of the anonymous listeners, from the
 * text.
 */
function listenerBodies(): Array<{ type: string; line: number; body: string }> {
  // The bodies are cut from the text with its strings emptied (a bracket inside a string can never unbalance the cut); the
  // event's name is read from the same line of the text with its strings kept (the two keep every line where it was).
  const s = normalise(MAIN_TS, 'main.ts')
  const named = MAIN_NAMES.split('\n')
  const out: Array<{ type: string; line: number; body: string }> = []
  for (const m of s.matchAll(/^(?:document|window)\.addEventListener\(''/gm)) {
    const line = s.slice(0, m.index as number).split('\n').length
    const type = /^(?:document|window)\.addEventListener\('([a-z]+)'/.exec(named[line - 1])?.[1]
    assert.ok(type, `main.ts:${line}: a listener without its event's name`)
    const open = s.indexOf('(', m.index as number)
    out.push({ type, line, body: s.slice(open, matchClose(s, open, '(', ')') + 1) })
  }
  assert.equal(out.length, (MAIN_NAMES.match(/^(?:document|window)\.addEventListener\('/gm) ?? []).length, 'every listener found')
  return out
}

/**
 * The functions a listener calls that the page's own drawing path calls too — each with why, and checked: it is called
 * by a listener and lies in a section's closure, else the row fails ("no longer shared").
 */
const SHARED_WITH_LISTENERS: ReadonlyArray<{ fn: string; key: string; reason: string }> = [
  { fn: 'promptBody', key: 'prompts', reason: 'the open prompt fields\' body, found by promptPush (the push of the section) and by the double-click handler' },
  { fn: 'promptRead', key: 'prompts', reason: 'reads the open fields into the draft — before a push (promptPush) and at a double click alike' },
  { fn: 'setText', key: 'prompts', reason: 'writes a node\'s text — the flash line of a push (promptSay) and the counter the input handler updates' },
  { fn: 'promptCount', key: 'prompts', reason: 'the field\'s character count — drawn by the section (promptFields) and updated by the input handler' },
]

// ---------------------------------------------------------------------------
// G1 — the static scan
// ---------------------------------------------------------------------------

test('2.1 §3 G1 rules 1–3, 5: the scan reads the page and the map it guards — SECTION_FIELDS and HOST_ONLY_FIELDS of the built module equal the text, RENDER = renderer()\'s switch = the map\'s keys (23), no template literal, at least 200 top-level functions', (t) => {
  const { SECTION_FIELDS, HOST_ONLY_FIELDS } = loadDashboard()
  // Rule 1: the built map and the text's — a key or a field in one and not the other fails; the scan never reads a stale copy.
  const text = sectionFieldsText()
  assert.deepEqual(Object.keys(text), Object.keys(SECTION_FIELDS))
  for (const key of Object.keys(SECTION_FIELDS)) assert.deepEqual(text[key], [...SECTION_FIELDS[key]], key)
  assert.deepEqual(HOST_ONLY_TEXT, [...HOST_ONLY_FIELDS])
  assert.deepEqual(LAYOUT_FIELDS, ['sections', 'showCost'])
  assert.deepEqual(CHROME_SECTIONS, ['provider', 'notices', 'controls', 'footer', 'drill'])
  // Rule 5: the roots — RENDER's pairs, renderer()'s switch and the map's keys, the same 23.
  const render = renderPairs()
  assert.deepEqual(rendererPairs(), render)
  assert.equal(render.length, 23)
  assert.deepEqual([...RENDER.keys()].sort(), Object.keys(SECTION_FIELDS).sort())
  for (const [key, fn] of render) assert.ok(PAGE.functions.has(fn), `${key}: ${fn} is not a top-level function of the page`)
  for (const fn of [...PROMPT_PATH, ...WRAPPERS, 'startLive', 'act']) assert.ok(PAGE.functions.has(fn), fn)
  // Rule 3: a sentinel against a scanner that silently finds none.
  t.diagnostic(`main.ts: ${PAGE.functions.size} top-level functions`)
  assert.ok(PAGE.functions.size >= 200, String(PAGE.functions.size))
  assert.ok(PAGE.functions.has('esc') && PAGE.functions.has('post'), 'the const arrows')
  // Rule 2: the page has no template literal (normalise throws at the first one), and no function declares a `vm` of its own —
  // a read through it would be another object's.
  assert.equal(normalise(MAIN_TS, 'main.ts').includes('`'), false)
  for (const f of PAGE.functions.values()) assert.equal(declaredIn(f).has('vm'), false, `${f.name} declares a vm of its own`)
})

test('2.1 §3 G1 rules 4–8: every section renderer reads — through every helper it calls — only what SECTION_FIELDS lists for it; tools and sessions read `pricing` for columnWords() alone, each row\'s condition checked; no renderer reaches another section\'s', (t) => {
  const { SECTION_FIELDS } = loadDashboard()
  const { failures, allowed } = checkSectionFields(SECTION_FIELDS)
  assert.deepEqual(failures, [])
  ALLOWED_UNLISTED.forEach((row, i) => {
    assert.ok(allowed.has(i), `ALLOWED_UNLISTED row ${row.key}/${row.field} is no longer needed — remove it`)
    const f = PAGE.functions.get(row.fn)
    assert.ok(f, row.fn)
    assert.equal(row.never.test(f.body), false, row.listIt)
    assert.ok(rootsOf(row.key).includes(row.fn), row.fn)
  })
  // A closure that held another section's renderer would hold its reads too. The spec's prototype, which stopped at no
  // wrapper, measured 203 functions for quota without its shadowing rule (2.1 §3 G1 rule 4); this scanner stops at the
  // wrappers (rule 5), so without the rule quota stays at 25 — what goes wrong is that keepFocus()'s local `act`, passed as
  // `BAR_ACTS.indexOf(act)`, becomes an edge to the click handler act() (G2's closure), and sPrompts' local `target`,
  // passed as `esc(target)`, an edge to the listeners' target() (rule 10) — so the shadowing rule is asserted on the page
  // itself here, and in the self-test (G4) by a parameter.
  const sizes: string[] = []
  for (const key of RENDER.keys()) {
    const closure = sectionClosure(key)
    sizes.push(`${key} ${closure.size}`)
    for (const [other, fn] of RENDER) if (other !== key) assert.equal(closure.has(fn), false, `${key} reaches ${fn}: ${closure.get(fn)?.join(' → ')}`)
  }
  t.diagnostic(`closure sizes: ${sizes.join(', ')}`)
  const quota = sectionClosure('quota')
  assert.equal(quota.has('act'), false, `quota reaches act(): ${quota.get('act')?.join(' → ')}`)
  assert.ok(quota.has('noReadingYet') && quota.size < 60, String(quota.size))
  // Rule 4's shadowing on the page: keepFocus() declares an `act` of its own and passes it as a value — no edge to act().
  const keepFocus = PAGE.functions.get('keepFocus')
  assert.ok(keepFocus && declaredIn(keepFocus).has('act') && /\bindexOf\(act\)/.test(keepFocus.body), 'keepFocus() passes its own act')
  assert.equal(PAGE.calls('keepFocus').has('act'), false, 'keepFocus()\'s local act is no edge to the click handler act()')
})

test('2.1 §3 G1 rule 9: no function of the page reads a host-only field (HOST_ONLY_FIELDS: allBudgets)', () => {
  const { HOST_ONLY_FIELDS } = loadDashboard()
  for (const f of PAGE.functions.values()) {
    for (const field of HOST_ONLY_FIELDS) assert.equal(PAGE.reads(f.name).has(field), false, `${f.name} reads vm.${field}`)
  }
})

test('2.1 §3 G1 rule 10: the click handler act() and every function the page\'s listeners call stand in no section\'s closure — but the four prompt helpers the push path shares, each row checked', () => {
  const listeners = listenerBodies().filter((l) => l.type !== 'message')
  assert.ok(listeners.length >= 20, String(listeners.length))
  const called = new Map<string, string>()
  const names = new Set(PAGE.functions.keys())
  for (const l of listeners) {
    for (const m of l.body.matchAll(new RegExp(`(?<![.\\w$])(${IDENT})\\s*\\(|[(,]\\s*(${IDENT})\\s*(?=[),])`, 'g'))) {
      const g = m[1] ?? m[2]
      if (names.has(g) && !called.has(g)) called.set(g, `the '${l.type}' listener at main.ts:${l.line}`)
    }
  }
  assert.ok(called.has('act'), 'act() is called by a listener')
  const shared = new Set(SHARED_WITH_LISTENERS.map((s) => s.fn))
  const met = new Set<string>()
  for (const key of RENDER.keys()) {
    const closure = sectionClosure(key)
    for (const [g, where] of called) {
      if (!closure.has(g)) continue
      const row = SHARED_WITH_LISTENERS.find((s) => s.fn === g && s.key === key)
      if (row) { met.add(g); continue }
      assert.fail(`${key}: ${g}, called by ${where}, is in the section's closure (via ${closure.get(g)?.join(' → ')}) — an event handler reads the state at the event and draws nothing; a renderer that reaches one reads what no fragment carries`)
    }
  }
  for (const row of SHARED_WITH_LISTENERS) {
    assert.ok(called.has(row.fn), `SHARED_WITH_LISTENERS row ${row.fn}: no listener calls it any more — remove it`)
    assert.ok(met.has(row.fn), `SHARED_WITH_LISTENERS row ${row.fn}: no longer in the ${row.key} closure — remove it`)
  }
  assert.equal(shared.size, SHARED_WITH_LISTENERS.length)
})

test('2.1 §3 G1 rule 11: the live tick — startLive and everything it calls — reads no view-model field (it redraws outside any fragment)', () => {
  const live = closureOf(['startLive'], new Set())
  assert.ok(live.size > 1, String(live.size))
  for (const fn of live.keys()) assert.deepEqual([...PAGE.reads(fn)], [], `${fn} (via ${live.get(fn)?.join(' → ')})`)
})

test('2.1 fix pass 2 (the verify pass\'s gap 2): the forms the scanner cannot see are not written — no computed read vm[…], no destructuring { … } = vm, no alias of the whole model, the model passed only to the functions VM_ARGUMENT_STOPS lists (each row checked); the one UI alias of §3 G1 rule 6 stays legal', (t) => {
  const { failures, stopsUsed, tokens } = unseenForms(MAIN_TS)
  t.diagnostic(`main.ts: ${tokens} bare vm / vm.ui, none of them a form the scan cannot see`)
  assert.deepEqual(failures, [])
  assert.ok(tokens >= 20, String(tokens))
  VM_ARGUMENT_STOPS.forEach((row, i) => {
    assert.ok(stopsUsed.has(i), `VM_ARGUMENT_STOPS row ${row.callee}() in ${row.where}: no call passes vm there any more — remove it`)
  })
  // The one legal UI alias is still written — sAgents' `const ui = vm.ui || {};` — and the scan reads through it.
  assert.match(PAGE.functions.get('sAgents')?.body ?? '', /\bconst ui = vm\.ui \|\| \{\};/)
  assert.ok([...PAGE.reads('sAgents')].some((r) => r.startsWith('ui.')), 'sAgents reads ui.<g> through its alias')
})

// ---------------------------------------------------------------------------
// G2 — the fragment path's shared wrappers
// ---------------------------------------------------------------------------

test('2.1 §3 G2 rules 1–6: what the shared wrappers read holds for every section — the project filter\'s note, the Claude Code–only sections, the accent, the fold, the drill marker, the prompts\' fields; nothing else', () => {
  const { SECTION_FIELDS } = loadDashboard()
  const lists = (key: string, field: string): boolean => (SECTION_FIELDS[key] as readonly string[] | undefined)?.includes(field as never) ?? false
  // The wrappers' closures, the renderers not entered (bodyHtml calls the renderer it is handed, not one by name).
  const closure = closureOf(WRAPPERS, new Set(RENDER.values()))
  const reads = readsOf(closure)
  const why = new Map<string, () => void>([
    // Rule 1: bodyHtml → filterNote (every fragment's body): every section the project filter does not reach, and the
    // Tokens section, lists projectFilterIgnoredBy; the bar is rebuilt from its chips.
    // 2.1 P2 (pinned and moved: test/dashboard.test.ts's 1.14 A5 rule 4 test held these two lines — the guard's rule).
    ['projectFilterIgnoredBy', () => {
      for (const key of [...PROJECT_FILTER_IGNORED, 'tokens']) assert.ok(lists(key, 'projectFilterIgnoredBy'), `${key}: filterNote reads vm.projectFilterIgnoredBy`)
      assert.ok(lists('controls', 'projectFilter'))
      assert.equal(readsOf(closureOf(['filterNote'], new Set())).has('projectFilterIgnoredBy'), true)
    }],
    // Rule 2: placeSection → leftOut — the page's Claude Code–only sections are the host's, and each lists the view and the reason.
    ['claudeOnly', () => {
      assert.deepEqual(CLAUDE_ONLY_SECTIONS, CLAUDE_ONLY_KEYS)
      for (const key of CLAUDE_ONLY_SECTIONS) assert.ok(lists(key, 'provider') && lists(key, 'claudeOnly'), key)
    }],
    // Rule 3: markProvider (the document root's accent, run by every render) — the provider section carries the view and is
    // always shown, so every switch pushes it.
    ['provider', () => {
      assert.ok(lists('provider', 'provider'))
      assert.ok(CHROME_SECTIONS.includes('provider'))
      assert.ok(readsOf(closureOf(['markProvider'], new Set())).has('provider'))
    }],
    // Rule 4: sectionHtml → collapsed — the fold is the reader's own <details>; the controls carry the whole UI state.
    ['ui', () => assert.ok(lists('controls', 'ui'))],
    ['ui.collapsed', () => assert.ok(lists('controls', 'ui'))],
    // Rule 5: renderSection's drill marker.
    ['drill', () => assert.ok(lists('drill', 'drill'))],
    // 2.1 P2 (a rule the spec did not name, measured): renderSection's prompt path — promptKeep/promptAfter, run for the key
    // 'prompts' alone — reads the list it keeps the open fields against; the prompts section carries it.
    ['prompts', () => {
      assert.ok(lists('prompts', 'prompts'))
      assert.match(PAGE.functions.get('renderSection')?.body ?? '', /const prompts = key === '' \? promptKeep\(body\) : null;/)
    }],
  ])
  for (const [r, { chain, also }] of reads) {
    if (LAYOUT_FIELDS.includes(r)) continue
    const rule = why.get(r)
    // Rule 6.
    assert.ok(rule, `a wrapper reads vm.${r} in ${chain[chain.length - 1]} (via ${chain.join(' → ')})${also.length ? ` and in ${also.join(', ')}` : ''} — every section's fragment would need it`)
    rule()
  }
  // Each rule's read is there — a rule that no longer applies is dropped here, not kept as dead text.
  for (const r of ['projectFilterIgnoredBy', 'claudeOnly', 'provider', 'ui.collapsed', 'drill', 'prompts']) assert.ok(reads.has(r), r)
})

// ---------------------------------------------------------------------------
// G3 — the three 2.0 holes, put back into a copy of the map
// ---------------------------------------------------------------------------

test('2.1 §3 G3: the three 2.0 holes put back into a copy of SECTION_FIELDS give exactly their failures — quota without provider 1 (noReadingYet), five sections without pricing 5 (columnWords), projects without projectFilter 1 (pressedProjects → projectChips); the map as shipped 0', () => {
  const { SECTION_FIELDS } = loadDashboard()
  const without = (keys: readonly string[], field: string): Record<string, string[]> => {
    const copy: Record<string, string[]> = {}
    for (const [k, v] of Object.entries(SECTION_FIELDS)) copy[k] = keys.includes(k) ? v.filter((f) => f !== field) : [...v]
    for (const k of keys) assert.ok((SECTION_FIELDS[k] as readonly string[]).includes(field as never), `${k} lists ${field}`)
    return copy
  }
  const tail = 'its fragment would arrive without it and draw the old value until a whole push (the F-RW-200-1 class)'
  // 1. F-RW-200-1 (49e7be7).
  assert.deepEqual(checkSectionFields(without(['quota'], 'provider')).failures, [
    `quota: reads vm.provider in noReadingYet (via sQuota → noReadingYet) but SECTION_FIELDS.quota does not list it — ${tail}`,
  ])
  // 2. The pricing hole (6077bf4).
  const five = ['tokens', 'models', 'records', 'projects', 'drill']
  const pricing = checkSectionFields(without(five, 'pricing')).failures
  assert.equal(pricing.length, 5, pricing.join('\n'))
  five.forEach((key, i) => {
    assert.match(pricing[i], new RegExp(`^${key}: reads vm\\.pricing in columnWords \\(via ${RENDER.get(key)} → (?:[A-Za-z]+ → )*columnWords\\) but SECTION_FIELDS\\.${key} does not list it — `))
  })
  // 3. The project-filter hole (6077bf4).
  assert.deepEqual(checkSectionFields(without(['projects'], 'projectFilter')).failures, [
    `projects: reads vm.projectFilter in projectChips (via sProjects → pressedProjects → projectChips) but SECTION_FIELDS.projects does not list it — ${tail}`,
  ])
  // 4. As shipped.
  assert.deepEqual(checkSectionFields(SECTION_FIELDS).failures, [])
})

// ---------------------------------------------------------------------------
// G4 — the scanner's self-test
// ---------------------------------------------------------------------------

test('2.1 §3 G4: the scanner on a synthetic page — a call, a call\'s argument, a shadowed name, a name inside a string, a comment, the UI alias, a function passed as a value — reads exactly what it should; the forms it cannot see fail by name (2.1 fix pass 2)', () => {
  const src = [
    'function sA() { return h1() }',
    'function h1() { return h2(vm.alpha) }',
    'function h2(x) { return vm.beta + x }',
    "function sB() { const h1 = 1; return 'h1(' + vm.gamma }",
    '// vm.delta',
    'function sC() { const ui = vm.ui || {}; return ui.eps }',
    'function sD() { return [1].map(h2) }',
    '',
  ].join('\n')
  const scan = scanPage(src, 'synthetic.ts')
  assert.deepEqual([...scan.functions.keys()].sort(), ['h1', 'h2', 'sA', 'sB', 'sC', 'sD'])
  const readsOfRoot = (root: string): string[] => [...readsOf(closureOf([root], new Set(), scan), scan).keys()].sort()
  assert.deepEqual(readsOfRoot('sA'), ['alpha', 'beta'])
  assert.deepEqual(readsOfRoot('sB'), ['gamma'])
  assert.deepEqual(readsOfRoot('sC'), ['ui.eps'])
  assert.deepEqual(readsOfRoot('sD'), ['beta'])
  assert.deepEqual([...scan.calls('sB')], [])
  assert.deepEqual([...scan.calls('sD')], ['h2'])
  // A template literal stops the scan with its line; a regular expression with a quote in it does not open a string.
  assert.throws(() => scanPage('function sE() {\n  return `${vm.zeta}`\n}\n', 'synthetic.ts'),
    /^Error: the scanner cannot read a template literal at synthetic\.ts:2 — teach it, or write the string with quotes$/)
  const re = scanPage("function sF() { return String(vm.eta).replace(/[\"']/g, '') + h2(1) }\nfunction h2(x) { return vm.theta + x }\n")
  assert.deepEqual([...readsOf(closureOf(['sF'], new Set(), re), re).keys()].sort(), ['eta', 'theta'])
  // A return type's object literal is no body.
  const typed = scanPage('function sG(): { a: string } | null { return vm.iota }\n')
  assert.deepEqual([...typed.reads('sG')], ['iota'])
  // A parameter shadows a top-level name it is called by (2.1 P2, the take-over: sB's string alone never needed the rule —
  // its `h1(` is emptied before the edges are read — so the shadowing is held here, called and passed as a value).
  const shadow = scanPage('function sH(h1, h2) { return h1() + [2].map(h2) + vm.kappa }\nfunction h1() { return vm.alpha }\nfunction h2() { return vm.beta }\n')
  assert.deepEqual([...shadow.calls('sH')], [])
  assert.deepEqual([...readsOf(closureOf(['sH'], new Set(), shadow), shadow).keys()], ['kappa'])
  // 2.1 fix pass 2 (the verify pass's gap 2): the forms the scanner cannot see fail by name, each with its line — and the
  // forms that read no field (the tests, the declaration, the assignment, the UI alias, the listed argument) do not.
  const tail = ' — the static scan reads vm.<field> and vm.ui.<field> only, so it cannot see which field this takes; write the read as vm.<field>'
  const forms = unseenForms([
    'let vm = null;',
    "function sI() { return vm['alpha'] }",
    'function sJ() { const { alpha } = vm; return alpha }',
    'function sK() { const v = vm; return v.alpha }',
    'function sL() { return h3(vm) }',
    'function sM() { return vm?.alpha }',
    'function sN() { const { eps } = vm.ui; return eps }',
    'function sO() { const u = vm.ui, w = 1; return u.eps + w }',
    'function sP() { return { model: vm } }',
    'function h3(x) { return x }',
    'function sQ() { if (!vm || vm === null) return \'\'; const ui = vm.ui || {}; return (vm && vm.ui ? ui.eps : vm ? 1 : 0) + h3(vm.beta) }',
    'function sR() { const ui = vm.ui; if (vm) return ui.eps }',
    "document.addEventListener('message', (ev) => { vm = ev.data; Object.assign(vm, ev.data) })",
    '',
  ].join('\n'), 'synthetic.ts')
  assert.deepEqual(forms.failures, [
    'sI: a computed read of the view model (vm[…]) at synthetic.ts:2' + tail,
    'sJ: a destructuring of the view model ({ … } = vm) at synthetic.ts:3' + tail,
    'sK: an alias of the whole model (= vm) at synthetic.ts:4' + tail,
    'sL: the whole model passed to h3() as its argument 1, which no row of VM_ARGUMENT_STOPS lists at synthetic.ts:5' + tail,
    'sM: an optional read of the view model (vm?.…) at synthetic.ts:6' + tail,
    'sN: a destructuring of the view model ({ … } = vm.ui) at synthetic.ts:7' + tail,
    'sO: an alias of the whole model (= vm.ui) at synthetic.ts:8' + tail,
    'sP: the whole model as a value (: vm }) at synthetic.ts:9' + tail,
  ])
  assert.deepEqual([...forms.stopsUsed], [0])
})
