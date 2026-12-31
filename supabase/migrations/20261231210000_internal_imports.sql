-- A single imported line may represent a movement with no matching ledger row.
-- Do not invent a paired transfer or rewrite any historical amounts.
alter table public.incomes add column if not exists is_internal_import boolean
  check (is_internal_import is not true or (is_historical is true and is_opening is not true
    and transfer_id is null and debt_id is null));
alter table public.expenses add column if not exists is_internal_import boolean
  check (is_internal_import is not true or (is_historical is true and transfer_id is null
    and debt_id is null and external_source is null and split_id is null));
notify pgrst, 'reload schema';
