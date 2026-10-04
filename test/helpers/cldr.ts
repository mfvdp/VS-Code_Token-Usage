// SPDX-FileCopyrightText: 2026 Frederik Marx
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * 2.1.2 C2 (audit A6-3): the CLDR the tests' quoted date examples were written against. The manifests quote what the
 * status bar prints (T15) — a weekday, a day period —, and `Intl` prints them from the runtime's CLDR: Node 22 builds
 * with ICU 77 (CLDR 47; 22.18 to 22.22, say) print Vietnamese `Th 2` for `Thứ 2` and Persian `قبل‌ازظهر` for `ق.ظ.`. The
 * comparisons that hold a quoted example to `Intl` run under CLDR 48 or later (Node 22.23 and later, ICU 78) and are
 * skipped, with this reason printed, on an older one; every other assertion of those tests runs everywhere.
 */
export const CLDR_MIN = 48

/** Whether the runtime's CLDR is the one the quoted examples follow. */
export const CLDR_HOLDS: boolean = Number(process.versions.cldr) >= CLDR_MIN

/** The skip reason, naming the runtime's CLDR and ICU. */
export const CLDR_SKIP = `the runtime's CLDR is ${process.versions.cldr ?? 'unknown'} (ICU ${process.versions.icu ?? 'unknown'}, Node ${process.versions.node}); the quoted date examples are CLDR ${CLDR_MIN}'s, compared under CLDR ${CLDR_MIN} or later only`
