// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * `vscode:uninstall` hook — best-effort removal of this extension's globalStorage directory.
 *
 * VS Code runs this only when the extension is uninstalled through the Extensions view (not
 * when the directory is deleted by hand, and not on an update), and it gives the script no
 * context at all: no extension id, no storage path, no API. So the location is derived from
 * the well-known user-data root of the editor this extension runs in, and nothing is deleted
 * unless the path ends in exactly `User/globalStorage/frederik.token-pace`.
 *
 * 2.1.1 audit A3-6: only the editor the copy being removed belongs to — the one whose extensions folder
 * holds this script (`~/.vscode/extensions/…` is VS Code's, `~/.cursor/extensions/…` Cursor's). Every
 * editor's storage was removed before, so uninstalling from one deleted another editor's snapshot, its only
 * copy of the usage older than the transcripts. An extensions folder of no known editor (a portable
 * install, `--extensions-dir`) removes nothing: storage left behind is the safe failure.
 *
 * It never throws and never touches anything else — a failed cleanup must not turn into a
 * failed uninstall.
 */

const fs = require('fs')
const os = require('os')
const path = require('path')

const EXTENSION_ID = 'frederik.token-pace'

/** Editors that share VS Code's user-data layout, by the folder their extensions live in (`~/<folder>/extensions`). */
const APP_DIR_BY_EXTENSIONS_FOLDER = {
  '.vscode': 'Code',
  '.vscode-insiders': 'Code - Insiders',
  '.vscode-oss': 'VSCodium',
  '.cursor': 'Cursor',
  '.windsurf': 'Windsurf',
}

/**
 * The editor whose extensions folder holds `scriptDir`: the user-data folder name of the nearest
 * `<.folder>/extensions/<this extension's folder>` above it, or null for an extensions folder of no known editor.
 */
function appDirOf(scriptDir) {
  const parts = path.resolve(scriptDir).split(path.sep)
  for (let i = parts.length - 2; i >= 1; i--) {
    if (parts[i] !== 'extensions' || !parts[i + 1].startsWith(`${EXTENSION_ID}-`)) continue
    const app = APP_DIR_BY_EXTENSIONS_FOLDER[parts[i - 1]]
    return typeof app === 'string' ? app : null
  }
  return null
}

function userDataRoot(app) {
  const home = os.homedir()
  if (!home) return null
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming')
    return path.join(appData, app)
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', app)
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(home, '.config')
  return path.join(xdg, app)
}

/** Guard against deleting anything but our own storage directory, whatever the roots say. */
function isOwnStorage(dir) {
  const parts = dir.split(path.sep)
  return (
    parts.length >= 3 &&
    parts[parts.length - 1] === EXTENSION_ID &&
    parts[parts.length - 2] === 'globalStorage' &&
    parts[parts.length - 3] === 'User'
  )
}

function main() {
  const app = appDirOf(__dirname)
  const root = app === null ? null : userDataRoot(app)
  for (const r of root === null ? [] : [root]) {
    const dir = path.join(r, 'User', 'globalStorage', EXTENSION_ID)
    try {
      if (!isOwnStorage(dir)) continue
      const stat = fs.lstatSync(dir)
      // Only a real directory, never a symlink pointing somewhere else.
      if (!stat.isDirectory()) continue
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      // Missing, in use, or not ours to remove — all fine, this is best effort.
    }
  }
}

try {
  main()
} catch {
  // Never fail an uninstall.
}
