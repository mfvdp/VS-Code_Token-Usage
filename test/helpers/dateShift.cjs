// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * A preload (`node -r test/helpers/dateShift.cjs`) that moves the wall clock by TP_SHIFT_MS milliseconds: `Date.now()`,
 * `new Date()` and `Date()` read the shifted time, and the times `fs` reports (stat, lstat, fstat and a file handle's
 * stat) move by the same amount, so a file written "now" still looks written now; utimes takes shifted times back to
 * real ones. Timers are not touched. Used by test/clockAhead.test.ts only (2.1.3 review round 3 R9-1: a test that
 * copied a dated fixture failed from the day its records aged past a retention) — never by an ordinary run.
 *
 * Plain JavaScript because `-r` loads it before any bundle; it is not part of the test build.
 */
'use strict'
const OFF = Number(process.env.TP_SHIFT_MS || 0)
if (OFF !== 0 && !globalThis.__tpShifted) {
  globalThis.__tpShifted = true
  const RealDate = Date
  const realNow = RealDate.now.bind(RealDate)
  let nowFn = () => realNow() + OFF
  const Shifted = new Proxy(RealDate, {
    construct(t, a, nt) { return Reflect.construct(t, a.length === 0 ? [realNow() + OFF] : a, nt === Shifted ? t : nt) },
    apply() { return new RealDate(realNow() + OFF).toString() },
    get(t, p) { return p === 'now' ? nowFn : Reflect.get(t, p, t) },
    set(t, p, v) { if (p === 'now') { nowFn = v; return true } return Reflect.set(t, p, v) },
  })
  globalThis.Date = Shifted
  const fs = require('fs')
  const shiftStats = (s) => {
    if (!s || typeof s.mtimeMs !== 'number') return s
    for (const k of ['atime', 'mtime', 'ctime', 'birthtime']) {
      const ms = s[k + 'Ms'] + OFF
      Object.defineProperty(s, k + 'Ms', { value: ms, writable: true, enumerable: true, configurable: true })
      Object.defineProperty(s, k, { value: new RealDate(ms), writable: true, enumerable: true, configurable: true })
    }
    return s
  }
  for (const name of ['statSync', 'lstatSync', 'fstatSync']) {
    const real = fs[name]
    fs[name] = function (...a) { return shiftStats(real.apply(this, a)) }
  }
  for (const name of ['stat', 'lstat', 'fstat']) {
    const real = fs[name]
    fs[name] = function (...a) {
      const cb = a[a.length - 1]
      if (typeof cb === 'function') a[a.length - 1] = (e, s) => cb(e, shiftStats(s))
      return real.apply(this, a)
    }
  }
  for (const name of ['stat', 'lstat']) {
    const real = fs.promises[name]
    fs.promises[name] = async function (...a) { return shiftStats(await real.apply(this, a)) }
  }
  const back = (t) => (t instanceof RealDate ? t.getTime() : typeof t === 'number' ? t * 1000 : typeof t === 'string' ? Number(t) * 1000 : t)
  const unshift = (t) => { const ms = back(t); return typeof ms === 'number' && Number.isFinite(ms) ? (ms - OFF) / 1000 : t }
  for (const name of ['utimesSync', 'lutimesSync']) { const real = fs[name]; fs[name] = function (p, a, m) { return real.call(this, p, unshift(a), unshift(m)) } }
  for (const name of ['futimesSync']) { const real = fs[name]; fs[name] = function (fd, a, m) { return real.call(this, fd, unshift(a), unshift(m)) } }
  for (const name of ['utimes', 'lutimes']) { const real = fs[name]; fs[name] = function (p, a, m, cb) { return real.call(this, p, unshift(a), unshift(m), cb) } }
  for (const name of ['utimes', 'lutimes']) { const real = fs.promises[name]; fs.promises[name] = function (p, a, m) { return real.call(this, p, unshift(a), unshift(m)) } }
  const realOpen = fs.promises.open
  let patchedFh = false
  fs.promises.open = async function (...a) {
    const fh = await realOpen.apply(this, a)
    if (!patchedFh) {
      patchedFh = true
      const proto = Object.getPrototypeOf(fh)
      const st = proto.stat
      proto.stat = async function (...b) { return shiftStats(await st.apply(this, b)) }
      const ut = proto.utimes
      if (ut) proto.utimes = function (x, y) { return ut.call(this, unshift(x), unshift(y)) }
    }
    return fh
  }
}
