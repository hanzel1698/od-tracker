import { describe, expect, it } from 'vitest'
import { autoRenewals, daysToMaturity, depositValue, interestAtMaturity, lineage, paidOutOn, suggestReinvestments, summarizeDeposits, termLabel } from './deposits'
import type { DepositType } from './types'

const fd = (o: Partial<{
  deposit_type: DepositType
  principal: number | null
  current_value: number | null
  maturity_amount: number | null
  maturity_date: string | null
  lien_marked: boolean | null
  status: string | null
}>) => ({
  deposit_type: 'FD' as DepositType,
  principal: 10000,
  current_value: null,
  maturity_amount: null,
  maturity_date: null,
  lien_marked: false,
  status: 'active',
  ...o,
})

describe('deposit values', () => {
  it('prefers the bank value over the principal', () => {
    expect(depositValue(fd({ current_value: 10616.66 }))).toBe(10616.66)
    expect(depositValue(fd({}))).toBe(10000)
    expect(depositValue(fd({ principal: null }))).toBe(0)
  })

  it('counts days to maturity, negative once passed', () => {
    expect(daysToMaturity(fd({ maturity_date: '2026-11-03' }), '2026-10-22')).toBe(12)
    expect(daysToMaturity(fd({ maturity_date: '2026-10-20' }), '2026-10-22')).toBe(-2)
    expect(daysToMaturity(fd({}), '2026-10-22')).toBeNull()
  })

  it('gives interest at maturity only for lump-sum FDs', () => {
    expect(interestAtMaturity(fd({ principal: 11000, maturity_amount: 11704 }))).toBe(704)
    expect(interestAtMaturity(fd({ deposit_type: 'RD', principal: null, maturity_amount: 161327 }))).toBeNull()
    expect(interestAtMaturity(fd({ maturity_amount: null }))).toBeNull()
  })

  it('labels terms in years when whole', () => {
    expect(termLabel(12)).toBe('1 year')
    expect(termLabel(120)).toBe('10 years')
    expect(termLabel(18)).toBe('18 months')
    expect(termLabel(null)).toBe('—')
  })
})

describe('summarizeDeposits', () => {
  const today = '2026-10-22'
  const s = summarizeDeposits(
    [
      fd({ principal: 11000, current_value: 11678.33, maturity_amount: 11704, maturity_date: '2026-11-03' }),
      fd({ principal: 21000, current_value: 22268.85, maturity_amount: 22344, maturity_date: '2026-11-10', lien_marked: true }),
      fd({ principal: 12000, current_value: 12000, maturity_amount: 12768, maturity_date: '2027-05-02' }),
      fd({ deposit_type: 'PPF', principal: null, current_value: 26568 }),
      fd({ principal: 9000, maturity_date: '2026-10-01' }), // matured, not yet updated
      fd({ principal: 50000, status: 'closed', maturity_date: '2025-01-01' }), // ignored
    ],
    today,
  )

  it('totals open deposits and splits lien from free', () => {
    expect(s.count).toBe(5)
    expect(s.principal).toBe(53000)
    expect(s.value).toBe(81515.18)
    expect(s.lienCount).toBe(1)
    expect(s.lienValue).toBe(22268.85)
    expect(s.freeCount).toBe(4)
    expect(s.freeValue).toBe(59246.33)
  })

  it('flags what is due soon and what has already matured', () => {
    expect(s.dueSoonCount).toBe(2)
    expect(s.dueSoonValue).toBe(34048)
    expect(s.maturedCount).toBe(1)
  })
})

describe('FD chains', () => {
  const today = '2026-12-11'
  const c = (id: number, o: Partial<import('./types').FixedDeposit>) => ({
    id, deposit_type: 'FD' as DepositType, principal: 10000, maturity_amount: null, opened_on: null, maturity_date: null,
    term_months: 12, closed_on: null, status: 'active', reinvested_into_id: null, ...o,
  })

  it('knows when an FD paid out', () => {
    expect(paidOutOn(c(1, { status: 'closed', maturity_date: '2026-11-03' }), today)).toBe('2026-11-03')
    expect(paidOutOn(c(1, { maturity_date: '2026-12-01' }), today)).toBe('2026-12-01') // past maturity, not yet marked closed
    expect(paidOutOn(c(1, { maturity_date: '2027-01-01' }), today)).toBeNull()
    expect(paidOutOn(c(1, { status: 'closed' }), today, '2025-11-10')).toBe('2025-11-10')
    expect(paidOutOn(c(1, { deposit_type: 'RD', status: 'closed', closed_on: '2026-01-01' }), today)).toBeNull()
  })

  it('counts bank auto-renewals from the date span', () => {
    expect(autoRenewals(c(1, { opened_on: '2025-10-09', maturity_date: '2027-10-09' }))).toBe(1)
    expect(autoRenewals(c(1, { opened_on: '2026-01-09', maturity_date: '2027-01-09' }))).toBe(0)
    expect(autoRenewals(c(1, { opened_on: '2026-01-09', maturity_date: null }))).toBe(0)
  })

  it('suggests the rounded-up FD opened after each payout, each once', () => {
    const fds = [
      c(1, { principal: 11000, maturity_amount: 11704, status: 'closed', maturity_date: '2026-11-03' }),
      c(2, { principal: 10000, maturity_amount: 10640, status: 'closed', maturity_date: '2026-11-03' }),
      c(3, { principal: 12000, opened_on: '2026-11-07' }),
      c(4, { principal: 12000, opened_on: '2026-11-07' }),
      c(5, { principal: 11000, opened_on: '2026-11-07' }),
      c(6, { principal: 15000, maturity_amount: 15960, status: 'closed', maturity_date: '2026-11-08' }), // nothing rounded up from it
      c(7, { principal: 19000, status: 'closed' }), // old row: no dates, no maturity amount
      c(8, { principal: 21000, opened_on: '2025-11-10' }),
      c(9, { principal: 17000, status: 'closed', maturity_date: '2025-02-07' }),
      c(10, { principal: 20325, opened_on: '2025-02-07', maturity_date: '2027-02-07' }), // opened with 19,000, renewed by the bank
    ]
    const s = suggestReinvestments(fds, today, (f) => (f.id === 7 ? '2025-11-10' : null))
    expect(Object.fromEntries(s)).toEqual({ 1: 3, 2: 5, 7: 8, 9: 10 })
    // already linked: neither side is suggested again
    fds[0] = { ...fds[0], reinvested_into_id: 4 }
    expect(suggestReinvestments(fds, today).get(1)).toBeUndefined()
  })

  it('walks the whole chain, pooled sources included', () => {
    const fds = [
      c(1, { opened_on: '2024-01-01', reinvested_into_id: 3 }),
      c(2, { opened_on: '2024-02-01', reinvested_into_id: 3 }),
      c(3, { opened_on: '2025-02-05', reinvested_into_id: 4 }),
      c(4, { opened_on: '2026-02-05' }),
      c(5, { opened_on: '2026-02-05' }),
    ]
    expect(lineage(3, fds).map((f) => f.id)).toEqual([1, 2, 3, 4])
    expect(lineage(4, fds).map((f) => f.id)).toEqual([1, 2, 3, 4])
    expect(lineage(5, fds).map((f) => f.id)).toEqual([5])
  })
})
