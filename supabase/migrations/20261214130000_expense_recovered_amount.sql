-- Recovering a due expense used to subtract the recovered amount from the
-- original expense row, which rewrote the month that purchase belonged to.
--
-- `recovered_amount` records how much of the due has come back while `amount`
-- stays the original expense. The repayment itself is written as a real income
-- row dated when the money arrived. Balance stays right (expense out, repayment
-- in) and history stays where it happened.
alter table public.expenses
  add column if not exists recovered_amount numeric not null default 0
  check (recovered_amount >= 0);
