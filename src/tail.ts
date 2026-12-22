// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

import * as fs from 'fs'
import { Cursor } from './types'

/** Opening without following a link, where the platform can refuse one (not on Windows). */
export const NO_FOLLOW = fs.constants.O_NOFOLLOW ?? 0

/**
 * Opens a file for reading, never through a link: with the flag where the platform has it, else — Windows, `noFollow` 0 —
 * by asking first. Throws for a link, as for a file that cannot be opened.
 */
export function openNoFollowSync(file: string, noFollow: number = NO_FOLLOW): number {
  if (noFollow === 0 && fs.lstatSync(file).isSymbolicLink()) throw new Error('a symbolic link is not opened')
  return fs.openSync(file, fs.constants.O_RDONLY | noFollow)
}

/**
 * Reads every COMPLETE line appended to a file since the last call.
 *
 * The cursor only advances past the last finished line — a half-written trailing
 * line is read again on the next pass. If the inode changes or the file shrinks, it
 * is re-read from the start; that covers rotation and atomic replacement, which would
 * otherwise silently undercount.
 *
 * The device number alone is not identity. It names the block device the file system
 * sits on, not the file system: a disk that enumerates as sda3 on one boot and sdb3 on
 * the next gives every file a new `dev` and the same `ino`. Treating that as a new file
 * re-read every transcript from the start into buckets that already held it — the
 * history doubled on every such boot. A changed `dev` with the same `ino` and no
 * shrink is therefore the same file; the cursor takes the new number and carries on.
 *
 * A file whose size and mtime are exactly what the last pass recorded is not
 * read: on a sweep over thousands of finished transcripts that is the difference
 * between a stat on the open handle and a read of the whole tail. The rotation
 * check runs first, because a replaced file can have the same size and an older
 * mtime.
 *
 * @param onRestart called before the first line whenever the file is re-read from the
 *   start, so derived per-file state (Codex baselines) is reset before it can taint a line
 * @returns true if the file was re-read from the start
 */
export async function readNewLines(
  file: string,
  cur: Cursor,
  onLine: (line: string) => void,
  maxBytes = 256 * 1024 * 1024,
  onRestart?: () => void,
): Promise<boolean> {
  // Open first, ask afterwards: every figure below — identity, size, mtime — comes from the
  // handle that is read, so nothing can change between a check and the read it guards. An
  // unchanged file costs an open and a stat instead of a stat alone; on a sweep over a
  // thousand finished transcripts that is a few milliseconds of kernel time per pass.
  // 2.1.1 audit A1-5: never through a link — the walk skips links, and a watcher event naming one must not read
  // the file it points to (privacy.md: symlinks are not followed while scanning). The flag concerns the last
  // path component only, so a root that is itself a link keeps working; Windows has no such flag (the scan
  // refuses a link among its listed files there itself).
  let fh: fs.promises.FileHandle
  try { fh = await fs.promises.open(file, fs.constants.O_RDONLY | NO_FOLLOW) } catch { return false }
  let restarted = false
  try {
    const st = await fh.stat()
    if (!sameFile(st, cur)) {
      cur.offset = 0
      cur.ino = st.ino
      cur.dev = st.dev
      restarted = true
      onRestart?.()
    } else if (st.dev !== cur.dev) {
      // The same file under a new device number (see above): keep the offset.
      cur.dev = st.dev
    }
    if (!restarted && st.size === cur.size && st.mtimeMs === cur.mtime) return false
    if (st.size <= cur.offset) {
      cur.size = st.size
      cur.mtime = st.mtimeMs
      return restarted
    }
    const start = cur.offset
    const end = Math.min(st.size, start + maxBytes)
    let pos = start
    // The unfinished line as the pieces read so far (2.1.1 audit A6-8): each chunk is searched for its own
    // newlines only, and the pieces are joined once, at the line's end — a line of many chunks was copied
    // and searched again from its first byte with every chunk, quadratic in its length.
    let pieces: Buffer[] = []
    // Byte position where the current incomplete line starts.
    let lineStart = start

    while (pos < end) {
      const len = Math.min(CHUNK, end - pos)
      const buf = Buffer.allocUnsafe(len)
      const { bytesRead } = await fh.read(buf, 0, len, pos)
      if (bytesRead <= 0) break
      const chunkStart = pos
      pos += bytesRead
      const data = buf.subarray(0, bytesRead)
      let from = 0
      for (;;) {
        const nl = data.indexOf(0x0a, from)
        if (nl < 0) break
        // The pieces are joined as bytes before decoding, so a multi-byte character split by the chunk
        // boundary is decoded whole rather than as two replacements.
        const bytes = pieces.length ? Buffer.concat([...pieces, data.subarray(from, nl)]) : data.subarray(from, nl)
        pieces = []
        // Advance by raw byte position, not by the re-encoded string: an invalid byte
        // sequence in the file would otherwise shift every later offset.
        lineStart = chunkStart + nl + 1
        from = nl + 1
        const line = bytes.toString('utf8')
        if (line.length) onLine(line)
        // 2.1.1 audit A1-7: committed with each line, so a read that fails later in the pass (a share that
        // drops, a removable disk) does not hand the lines already counted to the next pass again.
        cur.offset = lineStart
      }
      if (from < bytesRead) pieces.push(data.subarray(from))
    }
    if (lineStart === start && start < end && end < st.size) {
      // 2.1.1 audit A1-6: no line ends within maxBytes — one line longer than the cap. It is not counted
      // (it could not be before either), but the pass reads on to its end without keeping it, so the lines
      // after it are reached: before, every pass read the same maxBytes again and never got past them. The up to
      // maxBytes held of it are let go before the read goes on.
      pieces.length = 0
      const skipped = await skipToNewline(fh, end, st.size)
      if (skipped !== null) lineStart = skipped
    }
    cur.offset = lineStart
    // A pass cut short by maxBytes records what it consumed, not the file size: otherwise
    // the next sweep would take the untouched remainder for an unchanged file and skip it.
    cur.size = end < st.size ? lineStart : st.size
    cur.mtime = st.mtimeMs
  } finally {
    await fh.close()
  }
  return restarted
}

/** The size of one read. */
const CHUNK = 1 << 20

/**
 * The position just past the next newline at or after `from`, read in chunks and kept nowhere — the end of a
 * line longer than the tail's cap (2.1.1 audit A1-6). Null when the file ends first: the line is still
 * being written, and the next pass looks again.
 */
async function skipToNewline(fh: fs.promises.FileHandle, from: number, size: number): Promise<number | null> {
  const buf = Buffer.allocUnsafe(CHUNK)
  let pos = from
  while (pos < size) {
    const { bytesRead } = await fh.read(buf, 0, Math.min(CHUNK, size - pos), pos)
    if (bytesRead <= 0) return null
    const nl = buf.subarray(0, bytesRead).indexOf(0x0a)
    if (nl >= 0) return pos + nl + 1
    pos += bytesRead
  }
  return null
}

/**
 * Whether the file behind `st` is the one the cursor has read: the same inode, and not
 * shorter than what was consumed. The device number is deliberately not compared — see
 * `readNewLines`. Exported for the agent replay, which has to agree with this rule.
 */
export function sameFile(st: { ino: number; size: number }, cur: Pick<Cursor, 'ino' | 'offset'>): boolean {
  return st.ino === cur.ino && st.size >= cur.offset
}

/** A fresh cursor for a file that has never been read. */
export function newCursor(): Cursor {
  return { offset: 0, size: 0, ino: -1, dev: -1 }
}
