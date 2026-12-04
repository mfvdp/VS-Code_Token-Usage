// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Inventory and deletion of the extension's own storage — the mechanics behind
 * "Clear Stored Data". Real files in a temp directory, because the promise is
 * that the bytes are gone, not that a function returned true.
 */

import { strict as assert } from 'node:assert'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { test } from 'node:test'
import {
  bridgeBlocksDelete, deleteItems, isKeptCopyOf, deleteWarning, deleteWarningExternal, formatBytes, hookMirrorNote, inventory, MementoLike, PROJECT_SALT_KEY, STORED_MEMENTO_KEYS,
  StoredPaths, storedFile, storedFiles,
} from '../src/storage'
import { scratchDir } from './fixtures/helpers'
import { setBundle, setLocale } from '../src/i18n'
import { ADAPTERS, adapterFor } from '../src/adapters'


class FakeMemento implements MementoLike {
  store = new Map<string, unknown>()

  get<T>(key: string, defaultValue: T): T {
    return this.store.has(key) ? (this.store.get(key) as T) : defaultValue
  }

  update(key: string, value: unknown): PromiseLike<void> {
    if (value === undefined) this.store.delete(key)
    else this.store.set(key, value)
    return Promise.resolve()
  }
}

function pathsIn(dir: string): StoredPaths {
  return {
    state: path.join(dir, 'state.json'),
    quota: path.join(dir, 'quota.json'),
    history: path.join(dir, 'quotaHistory.json'),
    leader: path.join(dir, 'leader.json'),
    mirror: path.join(dir, 'statusline-mirror.json'),
    hookMirror: path.join(dir, 'agent-hook.jsonl'),
    keepWarm: path.join(dir, 'keepwarm.json'),
    prompts: path.join(dir, 'prompts.json'),
  }
}

test('the inventory names size and presence of every item', () => {
  const dir = scratchDir('storage')
  const paths = pathsIn(dir)
  fs.writeFileSync(paths.state, '{"version":5}')
  fs.writeFileSync(paths.quota, '[]')
  const memento = new FakeMemento()
  memento.store.set('networkConsent', 'granted')
  memento.store.set('tokenPace.ui', { range: '30d' })

  const items = inventory(paths, memento, { state: 'oldest day 2026-05-01' })
  const byKey = new Map(items.map((i) => [i.key, i]))

  // 1.8 P10 (§0a.7, pinned and changed): the keep-warm accounting, after the agent hook's mirror. 1.10 P3
  // (§0a.1, pinned and changed): the prompt list after it. 1.12 P9 (C9 rule 5, pinned and changed): the notification
  // channels after the alert state.
  assert.deepEqual(items.map((i) => i.key),
    ['state', 'quota', 'history', 'mirror', 'hookMirror', 'keepWarm', 'prompts', 'consent', 'alerts', 'notifications', 'ui'])
  assert.equal(byKey.get('state')!.present, true)
  assert.equal(byKey.get('state')!.bytes, 13)
  assert.equal(byKey.get('state')!.detail, 'oldest day 2026-05-01')
  assert.equal(byKey.get('history')!.present, false)
  assert.equal(byKey.get('history')!.bytes, 0)
  assert.equal(byKey.get('consent')!.present, true)
  assert.ok(byKey.get('consent')!.bytes > 0)
  assert.equal(byKey.get('alerts')!.present, false)
  assert.equal(byKey.get('ui')!.present, true)
})

test('the lease is not offered for deletion', () => {
  const dir = scratchDir('storage')
  const items = inventory(pathsIn(dir), new FakeMemento())
  assert.ok(!items.some((i) => i.label.includes('leader')))
})

test('deleting a file removes its interrupted temp sibling too', async () => {
  const dir = scratchDir('storage')
  const paths = pathsIn(dir)
  fs.writeFileSync(paths.state, '{}')
  fs.writeFileSync(`${paths.state}.tmp`, '{"half":')
  const memento = new FakeMemento()

  const result = await deleteItems(['state'], paths, memento)
  assert.deepEqual(result, { deleted: ['state'], failed: [] })
  assert.equal(fs.existsSync(paths.state), false)
  assert.equal(fs.existsSync(`${paths.state}.tmp`), false)
})

test('1.14 §0a.5 (§7a Q4): the project salt goes with the token snapshot — and with nothing else', async () => {
  const dir = scratchDir('storage')
  const paths = pathsIn(dir)
  fs.writeFileSync(paths.state, '{}')
  const memento = new FakeMemento()
  const salt = 'a1b2c3d4e5f60718293a4b5c6d7e8f90'
  memento.store.set(PROJECT_SALT_KEY, salt)
  memento.store.set('tokenPace.ui', { range: '7d' })
  // Every other item leaves it.
  await deleteItems(['quota', 'history', 'consent', 'alerts', 'notifications', 'ui', 'mirror', 'hookMirror', 'keepWarm', 'prompts'], paths, memento)
  assert.equal(memento.store.get(PROJECT_SALT_KEY), salt)
  assert.equal(PROJECT_SALT_KEY, 'tokenPace.projectSalt')
  // The token snapshot takes it along, after its file; the item's label is unchanged.
  const result = await deleteItems(['state'], paths, memento)
  assert.deepEqual(result, { deleted: ['state'], failed: [] })
  assert.equal(fs.existsSync(paths.state), false)
  assert.equal(memento.store.has(PROJECT_SALT_KEY), false)
  assert.equal(inventory(paths, memento).find((i) => i.key === 'state')?.label, 'Token snapshot (state.json)')
})

test('every temp shape the writers use is swept, and nothing else is', async () => {
  const dir = scratchDir('storage')
  const paths = pathsIn(dir)
  // One per writer: state.ts, statuslineBridge.ts, quotaHistory/lease/quota.ts, bridge.ts.
  const temps = [
    `${paths.mirror}.tmp`,
    `${paths.mirror}.48213.tmp`,
    `${paths.mirror}.tmp-48213-9f0c1a2b`,
    `${paths.mirror}.token-pace.tmp`,
  ]
  fs.writeFileSync(paths.mirror, '{"payload":{}}')
  for (const t of temps) fs.writeFileSync(t, '{"cwd":"/home/tester/work"}')
  // A neighbour that is not ours: same directory, different file.
  const neighbour = path.join(dir, 'other.json.tmp')
  fs.writeFileSync(neighbour, 'keep me')

  const result = await deleteItems(['mirror'], paths, new FakeMemento())
  assert.deepEqual(result, { deleted: ['mirror'], failed: [] })
  assert.equal(fs.existsSync(paths.mirror), false)
  for (const t of temps) assert.equal(fs.existsSync(t), false, `${path.basename(t)} survived`)
  assert.equal(fs.existsSync(neighbour), true, 'an unrelated temp file is not ours to delete')
})

test('a file that is already gone counts as deleted', async () => {
  const dir = scratchDir('storage')
  const result = await deleteItems(['quota', 'history', 'mirror'], pathsIn(dir), new FakeMemento())
  assert.deepEqual(result.deleted, ['quota', 'history', 'mirror'])
  assert.deepEqual(result.failed, [])
})

test('deleting the consent item clears every consent key, including the write consents', async () => {
  const dir = scratchDir('storage')
  const memento = new FakeMemento()
  memento.store.set('networkConsent', 'granted')
  memento.store.set('networkConsentOffered', true)
  memento.store.set('writeConsent.writeQuotaCache', 'granted')
  memento.store.set('writeConsent.statusLine', 'denied')
  memento.store.set('tokenPace.keepWarmConsent', 'granted')
  // 1.12 B3 rule 4 (§0a.11): the Keychain consent is one of the decisions.
  memento.store.set('networkConsentKeychain', 'granted')
  memento.store.set('tokenPace.alerts', { entries: {} })
  memento.store.set('tokenPace.ui', { range: '7d' })
  memento.store.set('tokenPace.bridge', { installedCommand: 'x' })

  await deleteItems(['consent', 'alerts', 'ui'], pathsIn(dir), memento)

  assert.equal(memento.store.has('networkConsent'), false)
  assert.equal(memento.store.has('networkConsentOffered'), false)
  assert.equal(memento.store.has('writeConsent.writeQuotaCache'), false)
  assert.equal(memento.store.has('writeConsent.statusLine'), false)
  // 1.8 §0b.3: the keep-warm consent is a decision like the others, and goes with them.
  assert.equal(memento.store.has('tokenPace.keepWarmConsent'), false)
  assert.equal(memento.store.has('networkConsentKeychain'), false)
  assert.equal(memento.store.has('tokenPace.alerts'), false)
  assert.equal(memento.store.has('tokenPace.ui'), false)
  // The install record is the only way back from an edited settings.json.
  assert.equal(memento.store.has('tokenPace.bridge'), true)
})

test('the notification channels are one item: the notifier\'s state and the channels\' consents, with its English log label — the network decisions and Reset Network Access Decision\'s keys do not hold them (1.12 C6 rule 3, C9 rule 5, §0a.11)', async () => {
  assert.deepEqual(STORED_MEMENTO_KEYS.notifications, ['tokenPace.notify', 'tokenPace.notifyConsent'])
  // A separate decision with its own command (C6 rule 3): the consent item does not take the channels' consents.
  assert.equal(STORED_MEMENTO_KEYS.consent.includes('tokenPace.notifyConsent'), false)
  // No secret key is known here: notifyHost.ts deletes the six after the same confirmation.
  assert.equal(Object.values(STORED_MEMENTO_KEYS).flat().some((k) => k.startsWith('tokenPace.notify.')), false)
  const dir = scratchDir('storage')
  const memento = new FakeMemento()
  memento.store.set('tokenPace.notify', { sent: { 'quotaThreshold:claude:session:300:1': 1 } })
  memento.store.set('tokenPace.notifyConsent', { ntfy: { host: 'ntfy.example.invalid', at: 1 } })
  memento.store.set('networkConsent', 'granted')
  const item = inventory(pathsIn(dir), memento, { notifications: 'Channels set up: 1' }).find((i) => i.key === 'notifications')
  assert.ok(item)
  assert.equal(item.label, 'Notification channels')
  assert.equal(item.present, true)
  assert.equal(item.detail, 'Channels set up: 1')
  const lines: string[] = []
  assert.deepEqual(await deleteItems(['notifications'], pathsIn(dir), memento, (m) => lines.push(m)), { deleted: ['notifications'], failed: [] })
  assert.equal(memento.store.has('tokenPace.notify'), false)
  assert.equal(memento.store.has('tokenPace.notifyConsent'), false)
  assert.equal(memento.store.get('networkConsent'), 'granted', 'another item was deleted with it')
  assert.deepEqual(lines, ['Stored data removed: Notification channels'])
})

test('a file that cannot be removed is reported, not swallowed', async () => {
  const dir = scratchDir('storage')
  const paths = pathsIn(dir)
  // A directory where a file is expected: unlink fails with EISDIR/EPERM.
  fs.mkdirSync(paths.quota)
  const result = await deleteItems(['quota'], paths, new FakeMemento())
  assert.deepEqual(result.deleted, [])
  assert.deepEqual(result.failed, ['quota'])
})

test('storedFile maps only the file-backed keys', () => {
  const paths = pathsIn('/nowhere')
  assert.equal(storedFile('state', paths), paths.state)
  assert.equal(storedFile('mirror', paths), paths.mirror)
  assert.equal(storedFile('hookMirror', paths), paths.hookMirror)
  assert.equal(storedFile('consent', paths), null)
})

// ---------------------------------------------------------------------------
// 1.6 P16: the agent hook's mirror
// ---------------------------------------------------------------------------

test('the agent hook\'s mirror is in the list, with the note that its script stays, and deleting it deletes it alone (1.6 P16)', async () => {
  const dir = scratchDir('storage')
  const paths = pathsIn(dir)
  // What a machine with the hook set up has in the storage: the script's copy, its mirror with a
  // rotation's temp file beside it, and the extension's own files.
  const script = path.join(dir, 'agent-hook.js')
  const scriptTemp = `${script}.4821.tmp`
  const line = '{"v":1,"ts":1790000000000,"event":"SubagentStart","sessionId":"s1","agentId":"a1","wait":"none"}\n'
  fs.writeFileSync(paths.hookMirror, line)
  fs.writeFileSync(`${paths.hookMirror}.4821.tmp`, line)
  fs.writeFileSync(script, '// the hook script\n')
  fs.writeFileSync(scriptTemp, '// half a copy\n')
  fs.writeFileSync(paths.mirror, '{"payload":{}}')
  fs.writeFileSync(paths.state, '{"version":8}')

  // Listed after the status-line mirror, by its file name, its size and the note the caller hands in.
  const items = inventory(paths, new FakeMemento(), { hookMirror: hookMirrorNote() })
  const item = items.find((i) => i.key === 'hookMirror')
  assert.ok(item, 'the hook mirror is missing from the list')
  assert.equal(item.label, 'Agent hook mirror (agent-hook.jsonl)')
  assert.equal(item.present, true)
  assert.equal(item.bytes, Buffer.byteLength(line))
  assert.equal(item.detail, 'The hook writes it again on its next call. Its script, agent-hook.js, stays while the hook is installed and goes with the extension\'s storage when Token Pace is uninstalled.')
  // The script is no item of its own: no label, no key names it.
  assert.equal(items.filter((i) => /agent-hook\.js(?!onl)/.test(i.label)).length, 0, items.map((i) => i.label).join(' | '))
  assert.deepEqual(storedFiles('hookMirror', paths), [paths.hookMirror])

  // Deleting it takes the mirror and its temp sibling, and nothing else — the script, the script's
  // own temp file, the status-line mirror and the snapshot stay.
  const log: string[] = []
  const result = await deleteItems(['hookMirror'], paths, new FakeMemento(), (m) => log.push(m))
  assert.deepEqual(result, { deleted: ['hookMirror'], failed: [] })
  assert.equal(fs.existsSync(paths.hookMirror), false)
  assert.equal(fs.existsSync(`${paths.hookMirror}.4821.tmp`), false)
  for (const kept of [script, scriptTemp, paths.mirror, paths.state]) {
    assert.equal(fs.existsSync(kept), true, `${path.basename(kept)} went with the hook mirror`)
  }
  assert.deepEqual(log, ['Stored data removed: Agent hook mirror (agent-hook.jsonl)'])
  // Not there at all, it is still an item — of no bytes — and deleting it again is no failure.
  const again = inventory(paths, new FakeMemento()).find((i) => i.key === 'hookMirror')
  assert.deepEqual([again?.present, again?.bytes], [false, 0])
  assert.deepEqual(await deleteItems(['hookMirror'], paths, new FakeMemento()), { deleted: ['hookMirror'], failed: [] })
})

test('sizes are readable', () => {
  assert.equal(formatBytes(482), '482 B')
  assert.equal(formatBytes(12_300), '12.3 kB')
  assert.equal(formatBytes(1_500_000), '1.5 MB')
  assert.equal(formatBytes(Number.NaN), '–')
  // 1.10 B4: the pick list's decimal mark is the reader's; the English above is what 1.9 printed.
  setLocale('de')
  try {
    assert.deepEqual([formatBytes(482), formatBytes(12_300), formatBytes(1_500_000)], ['482 B', '12,3 kB', '1,5 MB'])
  } finally {
    setLocale(undefined)
  }
})

// ---------------------------------------------------------------------------
// The one file outside globalStorage
// ---------------------------------------------------------------------------

test('the shared quota cache is listed only when its paths are supplied', () => {
  const dir = scratchDir('storage')
  const bare = inventory(pathsIn(dir), new FakeMemento())
  assert.equal(bare.some((i) => i.key === 'externalQuota'), false, 'a file we may not write was offered')

  const claude = path.join(dir, 'claude-usage.json')
  const codex = path.join(dir, 'codex-usage.json')
  fs.writeFileSync(claude, '{"schema_version":1}')
  const items = inventory(
    { ...pathsIn(dir), externalQuota: [claude, codex] },
    new FakeMemento(),
    { externalQuota: `${claude} · ${codex}` },
  )
  const item = items.find((i) => i.key === 'externalQuota')
  assert.ok(item, 'the shared cache is missing from the list')
  // One of the two exists: the item is present, and its size is the sum.
  assert.equal(item.present, true)
  assert.equal(item.bytes, 20)
  assert.ok(item.detail!.includes(codex), 'the picker line does not name both files')
  // It comes after the extension's own files and before the memento items. 1.10 P3 (§0a.1, pinned and
  // changed): the prompt list is one of those files. 1.12 P9 (C9 rule 5, pinned and changed): the notification
  // channels are a memento item.
  assert.deepEqual(
    items.map((i) => i.key),
    ['state', 'quota', 'history', 'mirror', 'hookMirror', 'keepWarm', 'prompts', 'externalQuota', 'consent', 'alerts', 'notifications', 'ui'],
  )
})

test('an empty or missing path list is not an item at all', () => {
  const dir = scratchDir('storage')
  const empty = inventory({ ...pathsIn(dir), externalQuota: [] }, new FakeMemento())
  assert.equal(empty.some((i) => i.key === 'externalQuota'), false)
  const blank = inventory({ ...pathsIn(dir), externalQuota: ['', '  '.trim()] }, new FakeMemento())
  assert.equal(blank.some((i) => i.key === 'externalQuota'), false)
})

test('deleting the shared cache removes both provider files and their temp siblings', async () => {
  const dir = scratchDir('storage')
  const claude = path.join(dir, 'claude-usage.json')
  const codex = path.join(dir, 'codex-usage.json')
  const temp = `${claude}.tmp`
  const neighbour = path.join(dir, 'someone-elses.json')
  for (const f of [claude, codex, temp, neighbour]) fs.writeFileSync(f, '{}')

  const paths = { ...pathsIn(dir), externalQuota: [claude, codex] }
  const result = await deleteItems(['externalQuota'], paths, new FakeMemento())

  assert.deepEqual(result, { deleted: ['externalQuota'], failed: [] })
  assert.equal(fs.existsSync(claude), false)
  assert.equal(fs.existsSync(codex), false)
  assert.equal(fs.existsSync(temp), false)
  assert.equal(fs.existsSync(neighbour), true, 'an unrelated file in the same directory was deleted')
})

test('storedFiles lists both cache files where storedFile can only name one', () => {
  const dir = scratchDir('storage')
  const paths = { ...pathsIn(dir), externalQuota: ['/a/claude.json', '/a/codex.json'] }
  assert.deepEqual(storedFiles('externalQuota', paths), ['/a/claude.json', '/a/codex.json'])
  assert.equal(storedFile('externalQuota', paths), null)
  assert.deepEqual(storedFiles('state', paths), [paths.state])
  assert.equal(storedFiles('consent', paths), null)
  assert.equal(storedFiles('externalQuota', pathsIn(dir)), null)
})

test('the two extra warnings say what deleting cannot undo', () => {
  assert.match(deleteWarningExternal(), /outside the extension storage/)
  assert.match(deleteWarningExternal(), /other tools/)
  assert.match(bridgeBlocksDelete(), /Disconnect Claude Status Line/)
  assert.match(bridgeBlocksDelete(), /settings\.json/)
})

// ---------------------------------------------------------------------------
// 2.1 P5 (§3 B1): Clear Stored Data names every provider that deletes its own files — from the registry
// ---------------------------------------------------------------------------

const SNAPSHOT_LINE = 'The token snapshot is rebuilt from the transcript files that are still on disk.'
const CLAUDE_LINE = 'Claude Code deletes its transcripts after 30 days by default, so usage history older than that is lost for good.'
const GEMINI_LINE = 'Gemini CLI deletes its chat recordings after 30 days by default, so usage history older than that is lost for good.'

test('2.1 §3 B1 rules 1–3: the token snapshot\'s warning is one sentence per line — the snapshot sentence, then Claude Code\'s and Gemini CLI\'s in registry order, no line naming Codex; the shared cache\'s sentence after a blank line as before; German the same three lines in German', () => {
  const lines = deleteWarning().split('\n')
  assert.deepEqual(lines, [SNAPSHOT_LINE, CLAUDE_LINE, GEMINI_LINE])
  assert.equal(lines.some((l) => l.includes('Codex')), false, lines.join('\n'))
  // The caller (extension.ts) is unchanged: the external sentence after a blank line, the snapshot's own lines before it.
  const extension = fs.readFileSync(path.join(__dirname, '..', 'src', 'extension.ts'), 'utf8')
  assert.ok(extension.includes('? `${deleteWarning()}\\n\\n${deleteWarningExternal()}`'), 'extension.ts joins the two warnings otherwise now')
  // The German bundle as the extension installs it: the three German lines, in the same order.
  const de = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'l10n', 'bundle.l10n.de.json'), 'utf8')) as Record<string, string>
  let german: string[] = []
  try {
    setBundle(de)
    setLocale('de')
    german = deleteWarning().split('\n')
  } finally {
    setBundle(undefined)
    setLocale(undefined)
  }
  assert.deepEqual(german, [
    'Der Token-Snapshot wird aus den Transkriptdateien neu aufgebaut, die noch auf der Platte liegen.',
    'Claude Code löscht seine Transkripte standardmäßig nach 30 Tagen, sodass jeder ältere Verbrauchsverlauf endgültig verloren ist.',
    'Gemini CLI löscht seine Chat-Aufzeichnungen standardmäßig nach 30 Tagen, sodass jeder ältere Verbrauchsverlauf endgültig verloren ist.',
  ])
  assert.deepEqual([SNAPSHOT_LINE, CLAUDE_LINE, GEMINI_LINE].map((key) => de[key]), german, 'each line is the bundle\'s value of its key')
})

test('2.1 §3 B1 rule 3: the registry is the source of the warning\'s provider lines — Codex given a sentence for one call stands between Claude Code\'s and Gemini CLI\'s, Claude Code without one drops out; restored after', () => {
  const claude = adapterFor('claude'), codex = adapterFor('codex')
  const saved = { claude: claude.clearDataNote, codex: codex.clearDataNote }
  try {
    Object.assign(codex, { clearDataNote: () => 'Codex deletes its rollouts in this test.' })
    assert.deepEqual(deleteWarning().split('\n'), [SNAPSHOT_LINE, CLAUDE_LINE, 'Codex deletes its rollouts in this test.', GEMINI_LINE])
    Object.assign(claude, { clearDataNote: () => null })
    assert.deepEqual(deleteWarning().split('\n'), [SNAPSHOT_LINE, 'Codex deletes its rollouts in this test.', GEMINI_LINE])
  } finally {
    Object.assign(claude, { clearDataNote: saved.claude })
    Object.assign(codex, { clearDataNote: saved.codex })
  }
  assert.deepEqual(deleteWarning().split('\n'), [SNAPSHOT_LINE, CLAUDE_LINE, GEMINI_LINE])
  // Every provider answers the question — a sentence of its own or null, never an empty line.
  for (const a of ADAPTERS) {
    const note = a.clearDataNote()
    assert.ok(note === null || (typeof note === 'string' && note.trim().length > 0 && !note.includes('\n')), `${a.id}: ${JSON.stringify(note)}`)
  }
})

test('the keep-warm accounting is in the list by its file name, and deleting it deletes it and its temp sibling alone (1.8 §0a.7)', async () => {
  const dir = scratchDir('storage')
  const paths = pathsIn(dir)
  const text = JSON.stringify({ v: 1, days: { '2026-09-24': { requests: 2, tokens: 64 } } })
  fs.writeFileSync(paths.keepWarm, text)
  fs.writeFileSync(`${paths.keepWarm}.tmp-4821`, text)
  fs.writeFileSync(paths.state, '{}')
  const item = inventory(paths, new FakeMemento()).find((i) => i.key === 'keepWarm')
  assert.ok(item)
  assert.equal(item.label, 'Keep-warm requests (keepwarm.json)')
  assert.equal(item.present, true)
  assert.equal(item.bytes, text.length)
  assert.deepEqual(storedFiles('keepWarm', paths), [paths.keepWarm])
  assert.equal(storedFile('keepWarm', paths), paths.keepWarm)
  const log: string[] = []
  assert.deepEqual(await deleteItems(['keepWarm'], paths, new FakeMemento(), (m) => log.push(m)), { deleted: ['keepWarm'], failed: [] })
  assert.equal(fs.existsSync(paths.keepWarm), false)
  assert.equal(fs.existsSync(`${paths.keepWarm}.tmp-4821`), false, 'the interrupted write of the file survived')
  assert.equal(fs.existsSync(paths.state), true)
  assert.deepEqual(log, ['Stored data removed: Keep-warm requests (keepwarm.json)'])
  // Gone: listed as absent, and deleting it again is no failure.
  assert.equal(inventory(paths, new FakeMemento()).find((i) => i.key === 'keepWarm')?.present, false)
  assert.deepEqual(await deleteItems(['keepWarm'], paths, new FakeMemento()), { deleted: ['keepWarm'], failed: [] })
})

test('the prompt list is in the list by its file name after the keep-warm accounting, and deleting it deletes it and its temp sibling alone (1.10 §0a.1)', async () => {
  const dir = scratchDir('storage')
  const paths = pathsIn(dir)
  const text = JSON.stringify({ v: 1, prompts: [{ id: 's-status' }, { id: 'u-abcd1234', title: 'Review', text: 'Review the last diff.' }] })
  fs.writeFileSync(paths.prompts, text)
  fs.writeFileSync(`${paths.prompts}.tmp-4821`, text)
  fs.writeFileSync(paths.keepWarm, '{}')
  const items = inventory(paths, new FakeMemento(), { prompts: '2 prompt(s)' })
  const keys = items.map((i) => i.key)
  assert.equal(keys.indexOf('prompts'), keys.indexOf('keepWarm') + 1)
  const item = items.find((i) => i.key === 'prompts')
  assert.ok(item)
  assert.equal(item.label, 'Prompts (prompts.json)')
  assert.equal(item.detail, '2 prompt(s)')
  assert.equal(item.present, true)
  assert.equal(item.bytes, text.length)
  assert.deepEqual(storedFiles('prompts', paths), [paths.prompts])
  assert.equal(storedFile('prompts', paths), paths.prompts)
  const log: string[] = []
  assert.deepEqual(await deleteItems(['prompts'], paths, new FakeMemento(), (m) => log.push(m)), { deleted: ['prompts'], failed: [] })
  assert.equal(fs.existsSync(paths.prompts), false)
  assert.equal(fs.existsSync(`${paths.prompts}.tmp-4821`), false, 'the interrupted write of the list survived')
  assert.equal(fs.existsSync(paths.keepWarm), true)
  // The log names the item by its English label — never a title or a text of the list.
  assert.deepEqual(log, ['Stored data removed: Prompts (prompts.json)'])
  assert.equal(inventory(paths, new FakeMemento()).find((i) => i.key === 'prompts')?.present, false)
})

test('2.1.1 audit A3-6: the uninstall hook removes the storage of the editor whose copy is removed — not VS Code Insiders\', VSCodium\'s or Cursor\'s — and nothing from an extensions folder of no known editor', () => {
  const { spawnSync } = require('node:child_process') as typeof import('node:child_process')
  const { ROOT } = require('./helpers/nls') as typeof import('./helpers/nls')
  const hook = fs.readFileSync(path.join(ROOT, 'scripts', 'uninstall.js'), 'utf8')
  const run = (extensionsFolder: string | null): { home: string; left: string[] } => {
    const home = scratchDir('uninstall')
    const config = process.platform === 'win32' ? path.join(home, 'AppData', 'Roaming')
      : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : path.join(home, '.config')
    for (const app of ['Code', 'Code - Insiders', 'VSCodium', 'Cursor', 'Windsurf']) {
      const storage = path.join(config, app, 'User', 'globalStorage', 'frederik.token-pace')
      fs.mkdirSync(storage, { recursive: true })
      fs.writeFileSync(path.join(storage, 'state.json'), '{}')
    }
    const extDir = extensionsFolder === null
      ? path.join(home, 'portable', 'data', 'ext', 'frederik.token-pace-2.1.0')
      : path.join(home, extensionsFolder, 'extensions', 'frederik.token-pace-2.1.0')
    fs.mkdirSync(path.join(extDir, 'scripts'), { recursive: true })
    const script = path.join(extDir, 'scripts', 'uninstall.js')
    fs.writeFileSync(script, hook)
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming') }
    if (process.platform !== 'win32' && process.platform !== 'darwin') env.XDG_CONFIG_HOME = config
    const r = spawnSync(process.execPath, [script], { env, encoding: 'utf8' })
    assert.equal(r.status, 0, r.stderr)
    const left = ['Code', 'Code - Insiders', 'VSCodium', 'Cursor', 'Windsurf']
      .filter((app) => fs.existsSync(path.join(config, app, 'User', 'globalStorage', 'frederik.token-pace')))
    return { home, left }
  }
  assert.deepEqual(run('.vscode').left, ['Code - Insiders', 'VSCodium', 'Cursor', 'Windsurf'])
  assert.deepEqual(run('.vscode-insiders').left, ['Code', 'VSCodium', 'Cursor', 'Windsurf'])
  assert.deepEqual(run('.vscode-oss').left, ['Code', 'Code - Insiders', 'Cursor', 'Windsurf'])
  assert.deepEqual(run('.cursor').left, ['Code', 'Code - Insiders', 'VSCodium', 'Windsurf'])
  assert.deepEqual(run('.windsurf').left, ['Code', 'Code - Insiders', 'VSCodium', 'Cursor'])
  // An extensions folder of no known editor: nothing is removed.
  assert.deepEqual(run(null).left, ['Code', 'Code - Insiders', 'VSCodium', 'Cursor', 'Windsurf'])
})

test('2.1.3 R4-6: the uninstall hook removes this extension\'s storage in every VS Code profile — User/profiles/<profile>/globalStorage — and nothing beside it, nothing behind a link', (t) => {
  const { spawnSync } = require('node:child_process') as typeof import('node:child_process')
  const { ROOT } = require('./helpers/nls') as typeof import('./helpers/nls')
  const hook = fs.readFileSync(path.join(ROOT, 'scripts', 'uninstall.js'), 'utf8')
  const home = scratchDir('uninstall-profiles')
  const config = process.platform === 'win32' ? path.join(home, 'AppData', 'Roaming')
    : process.platform === 'darwin' ? path.join(home, 'Library', 'Application Support') : path.join(home, '.config')
  const user = path.join(config, 'Code', 'User')
  const ours = (...under: string[]): string => path.join(user, ...under, 'globalStorage', 'frederik.token-pace')
  const made = [ours(), ours('profiles', '-6a1f2b3c'), ours('profiles', '4d5e6f70')]
  for (const dir of made) {
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'state.json'), '{}')
  }
  // Beside it: another extension's storage in a profile, and the profile's own files.
  const other = path.join(user, 'profiles', '4d5e6f70', 'globalStorage', 'someone.else')
  fs.mkdirSync(other, { recursive: true })
  fs.writeFileSync(path.join(user, 'profiles', '4d5e6f70', 'settings.json'), '{}')
  // A profile folder that is a link to somewhere else holding a folder of our name: left alone.
  const elsewhere = scratchDir('uninstall-elsewhere')
  const decoy = path.join(elsewhere, 'globalStorage', 'frederik.token-pace')
  fs.mkdirSync(decoy, { recursive: true })
  let linked = true
  try {
    fs.symlinkSync(elsewhere, path.join(user, 'profiles', 'linked'), 'dir')
  } catch {
    linked = false
    t.diagnostic('no symlink here; the link case is not run')
  }
  const extDir = path.join(home, '.vscode', 'extensions', 'frederik.token-pace-2.1.3')
  fs.mkdirSync(path.join(extDir, 'scripts'), { recursive: true })
  const script = path.join(extDir, 'scripts', 'uninstall.js')
  fs.writeFileSync(script, hook)
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming') }
  if (process.platform !== 'win32' && process.platform !== 'darwin') env.XDG_CONFIG_HOME = config
  const r = spawnSync(process.execPath, [script], { env, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  for (const dir of made) assert.equal(fs.existsSync(dir), false, `${path.relative(user, dir)} stayed`)
  assert.equal(fs.existsSync(other), true, 'another extension\'s storage went')
  assert.equal(fs.existsSync(path.join(user, 'profiles', '4d5e6f70', 'settings.json')), true)
  if (linked) assert.equal(fs.existsSync(decoy), true, 'a folder behind a linked profile went')
})

test('2.1.1 audit A3-5: deleting the token snapshot removes the copies kept of an unreadable one and the per-process temp files — nothing else', async () => {
  const dir = scratchDir('storage')
  const paths = pathsIn(dir)
  fs.writeFileSync(paths.state, '{}')
  fs.writeFileSync(`${paths.state}.unreadable-1790000000000`, '{"version":10}')
  fs.writeFileSync(`${paths.state}.tmp-4821`, '{"half":')
  fs.writeFileSync(`${paths.state}.exit.tmp-4821`, '{"half":')
  fs.writeFileSync(`${paths.state}.unreadable-notes`, 'not ours')
  fs.writeFileSync(path.join(dir, 'other.json.unreadable-1790000000000'), 'not ours')
  const result = await deleteItems(['state'], paths, new FakeMemento())
  assert.deepEqual(result, { deleted: ['state'], failed: [] })
  const left = fs.readdirSync(dir).filter((n) => n.includes('state.json') || n.includes('unreadable')).sort()
  assert.deepEqual(left, ['other.json.unreadable-1790000000000', 'state.json.unreadable-notes'])
})

test('2.1.3 R7-6: deleting the quota history removes the copies kept of an unreadable one (quotaHistory.json.corrupt-<ms>) — digits only, nothing else', async () => {
  const dir = scratchDir('storage-corrupt')
  const paths = pathsIn(dir)
  fs.writeFileSync(paths.history, '{"version":2,"samples":[]}')
  fs.writeFileSync(`${paths.history}.corrupt-1796354054000`, '{"version":2,"samples":[{"s":"claude","p":42}]}')
  fs.writeFileSync(`${paths.history}.corrupt-notes`, 'not ours')
  fs.writeFileSync(path.join(dir, 'other.json.corrupt-1796354054000'), 'not ours')
  const result = await deleteItems(['history'], paths, new FakeMemento())
  assert.deepEqual(result, { deleted: ['history'], failed: [] })
  const left = fs.readdirSync(dir).filter((n) => n.includes('corrupt') || n.startsWith('quotaHistory')).sort()
  assert.deepEqual(left, ['other.json.corrupt-1796354054000', 'quotaHistory.json.corrupt-notes'])
  assert.equal(isKeptCopyOf('quotaHistory.json.corrupt-1796354054000', 'quotaHistory.json'), true)
  assert.equal(isKeptCopyOf('quotaHistory.json.corrupt-', 'quotaHistory.json'), false)
  assert.equal(isKeptCopyOf('quotaHistory.json.corrupt-12a', 'quotaHistory.json'), false)
})
