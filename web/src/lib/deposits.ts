// Pure helpers for the deposits portfolio (FDs, the RD, the PPF).
import { differenceInCalendarMonths, parseISO } from 'date-fns'
import { daysBetween, round2 } from './calc'
import type { FixedDeposit } from './types'

type Fd = Pick<
  FixedDeposit,
  'deposit_type' | 'principal' | 'current_value' | 'maturity_amount' | 'maturity_date' | 'lien_marked' | 'status'
>

export const isOpenDeposit = (f: Pick<FixedDeposit, 'status'>) => f.status !== 'closed'

/** What the deposit is worth now: the bank's current value, else the principal. */
export const depositValue = (f: Pick<FixedDeposit, 'current_value' | 'principal'>) => Number(f.current_value ?? f.principal ?? 0)

/** Days until maturity (negative once it has passed); null when there is no maturity date. */
export function daysToMaturity(f: Pick<FixedDeposit, 'maturity_date'>, todayISO: string): number | null {
  return f.maturity_date ? daysBetween(todayISO, f.maturity_date) : null
}

/** Interest the FD pays over its term. Only meaningful for a lump-sum deposit. */
export function interestAtMaturity(f: Pick<FixedDeposit, 'deposit_type' | 'principal' | 'maturity_amount'>): number | null {
  if (f.deposit_type !== 'FD' || f.principal == null || f.maturity_amount == null) return null
  return round2(f.maturity_amount - f.principal)
}

/** "1 year", "10 years", "18 months". */
export function termLabel(months: number | null | undefined): string {
  if (!months) return '—'
  if (months % 12 === 0) return `${months / 12} year${months === 12 ? '' : 's'}`
  return `${months} month${months === 1 ? '' : 's'}`
}

export interface DepositSummary {
  count: number
  principal: number
  value: number
  maturityValue: number
  lienCount: number
  lienValue: number
  freeCount: number
  freeValue: number
  dueSoonCount: number
  dueSoonValue: number
  maturedCount: number
}

/** Totals over open deposits. "Due soon" is maturity within `soonDays` (default 30). */
export function summarizeDeposits(fds: Fd[], todayISO: string, soonDays = 30): DepositSummary {
  const s: DepositSummary = {
    count: 0, principal: 0, value: 0, maturityValue: 0, lienCount: 0, lienValue: 0,
    freeCount: 0, freeValue: 0, dueSoonCount: 0, dueSoonValue: 0, maturedCount: 0,
  }
  for (const f of fds) {
    if (!isOpenDeposit(f)) continue
    const v = depositValue(f)
    s.count++
    s.principal += Number(f.principal ?? 0)
    s.value += v
    s.maturityValue += Number(f.maturity_amount ?? 0)
    if (f.lien_marked) {
      s.lienCount++
      s.lienValue += v
    } else {
      s.freeCount++
      s.freeValue += v
    }
    const d = daysToMaturity(f, todayISO)
    if (d != null && d < 0) s.maturedCount++
    else if (d != null && d <= soonDays) {
      s.dueSoonCount++
      s.dueSoonValue += Number(f.maturity_amount ?? v)
    }
  }
  for (const k of ['principal', 'value', 'maturityValue', 'lienValue', 'freeValue', 'dueSoonValue'] as const) s[k] = round2(s[k])
  return s
}

// ---- FD chains: a matured FD's payout, rounded up, opens the next FD ----

type ChainFd = Pick<
  FixedDeposit,
  'id' | 'deposit_type' | 'principal' | 'maturity_amount' | 'opened_on' | 'maturity_date' | 'term_months' | 'closed_on' | 'status' | 'reinvested_into_id'
>

/** One year at 6.25% compounded quarterly; used when the bank's maturity amount is unknown. */
const ONE_YEAR_GROWTH = 1.064

/** The date an FD paid out to savings, or null while it is still running. `fallback` covers old rows with no dates. */
export function paidOutOn(f: ChainFd, todayISO: string, fallback: string | null = null): string | null {
  if (f.deposit_type !== 'FD') return null
  if (f.status === 'closed') return f.closed_on ?? f.maturity_date ?? fallback
  return f.maturity_date && f.maturity_date < todayISO ? f.maturity_date : null
}

export const payoutAmount = (f: ChainFd) => Number(f.maturity_amount ?? Math.round(Number(f.principal ?? 0) * ONE_YEAR_GROWTH))

/** Times the bank renewed the FD itself (same account no.): its start-to-maturity span covers more than one term. */
export function autoRenewals(f: Pick<FixedDeposit, 'opened_on' | 'maturity_date' | 'term_months'>): number {
  if (!f.opened_on || !f.maturity_date || !f.term_months) return 0
  return Math.max(Math.round(differenceInCalendarMonths(parseISO(f.maturity_date), parseISO(f.opened_on)) / f.term_months) - 1, 0)
}

/**
 * For each paid-out FD not yet linked, the FD most likely opened from its payout:
 * opened from a week before to 45 days after the payout, with a principal that is
 * the payout rounded up (at most 1,500 more). Earliest payouts pick first; each new
 * FD is suggested once.
 */
export function suggestReinvestments<T extends ChainFd>(fds: T[], todayISO: string, fallback: (f: T) => string | null = () => null): Map<number, number> {
  const taken = new Set(fds.map((f) => f.reinvested_into_id).filter((x): x is number => x != null))
  const out = new Map<number, number>()
  const matured = fds
    .map((f) => ({ f, on: paidOutOn(f, todayISO, fallback(f)) }))
    .filter((x): x is { f: T; on: string } => !!x.on && x.f.reinvested_into_id == null && x.f.principal != null)
    .sort((a, b) => a.on.localeCompare(b.on))
  for (const { f, on } of matured) {
    const amt = payoutAmount(f)
    let best: ChainFd | null = null
    let bestScore = Infinity
    for (const n of fds) {
      if (n.id === f.id || n.deposit_type !== 'FD' || taken.has(n.id) || !n.opened_on || n.principal == null) continue
      const gap = Math.abs(daysBetween(on, n.opened_on))
      // a bank-renewed FD shows its renewed principal; compare what it was opened with
      const excess = n.principal / ONE_YEAR_GROWTH ** autoRenewals(n) - amt
      if (daysBetween(on, n.opened_on) < -7 || gap > 45 || excess < 0 || excess > 1500) continue
      // the nearest opening date wins; on the same day, the smaller top-up
      const score = gap * 1000 + excess
      if (score < bestScore) [best, bestScore] = [n, score]
    }
    if (best) {
      out.set(f.id, best.id)
      taken.add(best.id)
    }
  }
  return out
}

/** Every FD in `id`'s chain: all it came from, itself, and where its money went next; oldest first. */
export function lineage<T extends ChainFd>(id: number, fds: T[]): T[] {
  const byId = new Map(fds.map((f) => [f.id, f]))
  const seen = new Set<number>()
  const back = (i: number) => {
    if (seen.has(i)) return
    seen.add(i)
    for (const f of fds) if (f.reinvested_into_id === i) back(f.id)
  }
  back(id)
  for (let next = byId.get(id)?.reinvested_into_id; next != null && !seen.has(next); next = byId.get(next)?.reinvested_into_id) seen.add(next)
  return [...seen].map((i) => byId.get(i)).filter((f): f is T => !!f).sort((a, b) => (a.opened_on ?? '').localeCompare(b.opened_on ?? ''))
}
