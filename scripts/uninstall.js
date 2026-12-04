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

/**
 * Guard against deleting anything but our own storage directory, whatever the roots say: the default profile's
 * `User/globalStorage/<id>`, or (2.1.3 R4-6) a profile's `User/profiles/<profile>/globalStorage/<id>`.
 */
function isOwnStorage(dir) {
  const parts = dir.split(path.sep)
  const n = parts.length
  if (n < 3 || parts[n - 1] !== EXTENSION_ID || parts[n - 2] !== 'globalStorage') return false
  if (parts[n - 3] === 'User') return true
  return n >= 5 && parts[n - 4] === 'profiles' && parts[n - 5] === 'User' && parts[n - 3].length > 0
    && parts[n - 3] !== '.' && parts[n - 3] !== '..'
}

/**
 * 2.1.3 R4-6: every storage of this extension under one user-data root — the default profile's and each other
 * profile's (VS Code keeps a profile's extension storage in `User/profiles/<profile>/globalStorage/<id>`). The hook runs
 * only when the extension leaves the disk, which all profiles share, so none of them is still in use.
 */
function storagesOf(root) {
  const dirs = [path.join(root, 'User', 'globalStorage', EXTENSION_ID)]
  const profiles = path.join(root, 'User', 'profiles')
  let names = []
  try {
    // The profiles folder itself must be a real directory, not a link to somewhere else.
    if (fs.lstatSync(profiles).isDirectory()) names = fs.readdirSync(profiles)
  } catch {
    names = []
  }
  for (const name of names) dirs.push(path.join(profiles, name, 'globalStorage', EXTENSION_ID))
  return dirs
}

/** True when `dir` and every folder between it and `stop` is a real directory — no link anywhere on the way. */
function realDirectoryChain(dir, stop) {
  for (let d = dir; d !== stop; d = path.dirname(d)) {
    if (!fs.lstatSync(d).isDirectory()) return false
    if (path.dirname(d) === d) return false
  }
  return true
}

function main() {
  const app = appDirOf(__dirname)
  const root = app === null ? null : userDataRoot(app)
  for (const r of root === null ? [] : [root]) {
    for (const dir of storagesOf(r)) {
      try {
        if (!isOwnStorage(dir)) continue
        // Only a real directory, never a symlink pointing somewhere else — nor, for a profile, one reached through a
        // linked profile or globalStorage folder.
        const profiles = path.join(r, 'User', 'profiles')
        const stop = dir.startsWith(profiles + path.sep) ? profiles : path.dirname(dir)
        if (!realDirectoryChain(dir, stop)) continue
        fs.rmSync(dir, { recursive: true, force: true })
      } catch {
        // Missing, in use, or not ours to remove — all fine, this is best effort.
      }
    }
  }
}

try {
  main()
} catch {
  // Never fail an uninstall.
}
