-- =============================================================================
-- FDs & OD Tracker: FD chains. When an FD matures and is credited to savings,
-- the amount is rounded up and put into a new FD. reinvested_into_id points
-- from the matured FD to that new FD, so FDs link into a chain over the years.
-- Several matured FDs may point at one new FD (amounts pooled).
--
-- Run after 0004_closure_credit.sql. An FD the bank auto-renewed (lien still
-- on at maturity) keeps its account number, so it stays one row: no link.
-- =============================================================================

alter table public.fixed_deposits
  add column reinvested_into_id bigint references public.fixed_deposits (id) on delete set null
    check (reinvested_into_id <> id);

create index fixed_deposits_reinvested_into_idx on public.fixed_deposits (reinvested_into_id);

notify pgrst, 'reload schema';
