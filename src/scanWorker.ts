// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

import { parentPort, workerData } from 'worker_threads'
import { Aggregator } from './agg'
import { configureRoots } from './discover'
import { ScanContext, scan } from './scan'
import { TimeConfig } from './time'
import { Snapshot, Source } from './types'

/** What the extension hands over: `new Worker(file, { workerData })`. */
export interface ScanWorkerData {
  snapshot?: Snapshot
  ctx?: ScanContext
  /** Zone for addressing late lines into rolled-up buckets; system zone when absent. */
  timeConfig?: TimeConfig
  /**
   * Each provider's directory setting (`tokenPace.claudeDir`, `tokenPace.codexDir`, …) — 2.0 §3 A3
   * rule 6: one field for every provider. A worker thread inherits the environment but not the
   * settings, so without these it would silently scan the default home while the main thread
   * watches a relocated one.
   */
  dirs?: Partial<Record<Source, string[]>>
}

/**
 * Cold-start full scan on its own thread. Parsing roughly 1 GB of transcripts
 * on the extension host would freeze the entire UI.
 */
async function main(): Promise<void> {
  const data: ScanWorkerData = workerData ?? {}
  if (data.dirs) configureRoots(data.dirs)
  // 1.14 §3 A7: a folder's name kept only while names are on — the same rule the host restores by.
  const agg = Aggregator.fromSnapshot(data.snapshot, data.ctx?.attribution ?? 'none', data.ctx ? !data.ctx.hashProjects : false)
  if (data.timeConfig) agg.timeConfig = data.timeConfig
  let last = 0
  const counted = await scan(agg, {
    ctx: data.ctx,
    onProgress: (p) => {
      const now = Date.now()
      if (now - last < 250 && p.done !== p.total) return
      last = now
      parentPort?.postMessage({ type: 'progress', done: p.done, total: p.total })
    },
  })
  // 2.0 §3 B1/B5: the Gemini reader's counts of what it set aside — numbers only, for the host's log.
  parentPort?.postMessage({ type: 'done', snapshot: agg.toSnapshot(), counted, gemini: agg.geminiQuality() })
}

main().catch((err) => {
  parentPort?.postMessage({ type: 'error', message: String(err?.stack ?? err) })
})
