# Aziz next — balance, currency and debts overhaul

Source issue: [precatfa-creator/aziz#1](https://github.com/precatfa-creator/aziz/issues/1)
Working branch: `fix/issue-1-balances-currency-debts`
Base: `main` at v1.15.1

This repo is the implementation checkout for the issue. `main` keeps the original
v1.15.1 code untouched until the work is merged. The live Supabase project is
`qgoxtxmkqmekasqiakby`; migrations are applied from `supabase/migrations/` with a
direct Postgres connection (`POSTGRES_URL_NON_POOLING` in `.env.local`).

## Non-negotiables

- Every schema change is a numbered migration file, additive and idempotent.
- A migration is applied to the live project only after the client builds and the
  self-checks pass.
- The original repo (`precatfa-creator/aziz`) is not modified.
- Money moved by debts is real ledger money: a debt never changes a wallet
  balance on its own, only the income/expense rows linked to it do.

## Decisions

1. **Refunds.** A refunded expense contributes zero to balance and spending,
   exactly as `mapExpense` and the viewer SQL already do. `walletBalance` and
   `isSpending` now read `isRefunded` explicitly so the rule cannot drift.
2. **Due recovery.** Recovering a due expense no longer rewrites the original
   expense amount. It records a repayment income dated now, in the expense's
   wallet and currency, and increments `expenses.recovered_amount`. The original
   month keeps its spending; the repayment month gets the money back.
3. **Currency on wallet pick.** Picking a wallet sets the form currency to the
   wallet's primary currency. If the user then switches currency manually, the
   form warns that the amount will live in a separate currency bucket inside that
   wallet, and offers to start an exchange at the saved rate.
4. **Historical rows.** Closing balances use every row. Historical rows are
   excluded only from period stats (income/expense cards, charts, recent list).
5. **Hidden wallets.** `wallets.count_in_total` defaults to true. Hiding a wallet
   from the dashboard no longer removes it from net worth; a separate switch
   opts a wallet out of the total. The dashboard shows how much of the total sits
   in hidden wallets.
6. **Debts.** A debt is an independent obligation with a direction
   (`owed_to_me` / `i_owe`), original `amount`, currency and status. The initial
   lending/borrowing is also a real ledger row linked with `debt_id` and
   `debt_role = 'principal'`. Repayments are linked rows with
   `debt_role = 'repayment'`; only repayments reduce what remains. A debt's
   `status` is derived from the repayments (`open` → `settled`), with
   `written_off` as a manual escape hatch.
7. **Migrating dues.** Each outstanding due becomes an owed-to-me debt linked
   to its expense. The original amount is preserved when available. Earlier
   recoveries count as `legacy_repaid` so no fictitious dated income is needed.
8. **Ledger categories.** Lending, borrowing, repayment received and repayment
   paid each have a category. The client recreates missing categories.

## Phases

### Phase 1 — balances, currency and the five reported bugs
- [x] `walletBalance` / `isSpending` treat refunded rows explicitly
- [x] `recoverDue` records a dated repayment instead of editing the past
- [x] Dashboard bar chart uses earnings (no transfer-in legs)
- [x] Wallet pick sets the form currency; mismatch warning + exchange shortcut
- [x] Dashboard balances use all rows, including historical
- [x] Self-checks cover refunds and due recovery

### Phase 2 — real total balance
- [x] Migration: `wallets.count_in_total boolean not null default true`
- [x] Wallet form switch + map/type plumbing
- [x] Dashboard counts hidden wallets unless opted out; shows hidden subtotal
- [x] Hidden no longer means archived in the ledger wallet picker

### Phase 3 — debts as a first-class type
- [x] Migration: `debts`, `debt_id` / `debt_role` on incomes and expenses, RLS,
      timestamps, realtime trigger, indexes
- [x] Migration: debt categories, trash support, migrate `is_due` rows
- [x] Types, mapper, context state/CRUD, realtime refetch
- [x] Debt screen: add, edit, repay, write off, delete, overdue + per-currency summary
- [x] Dashboard debt/overdue visibility and navigation
- [x] Backup/restore and round-trip check include debts
- [x] Self-checks for remaining/overdue math

### Later (explicitly deferred by the issue)
- [ ] “For month” field on salary income
- [ ] Recurring marker on a Jamiya group
- [ ] Monthly budget per category

## Migration log

| File | Purpose | Applied to live |
| --- | --- | --- |
| `20261214120000_wallet_count_in_total.sql` | hidden ≠ excluded from total | 2026-12-14, verified |
| `20261214130000_expense_recovered_amount.sql` | track due repayments without rewriting amount | 2026-12-14, verified |
| `20261214140000_debts.sql` | debt table, links, RLS, categories, trash, realtime, due migration | 2026-12-14, verified |

## Verification

- `npx tsx src/lib/walletBalance.check.ts`
- `npx tsx src/lib/debtTotals.check.ts`
- `node --experimental-strip-types src/lib/backupRoundTrip.check.ts`
- `node supabase/sharing.check.mjs` (runs every migration on PGlite)
- `npm run lint`
- `npm run build`

## Results

The production migration ran in a single transaction after a rollback rehearsal.
One due became one debt. The linked expense retained its amount, wallet, currency
and date. All wallets still count in the total. The three migration versions were
recorded. The older Supabase migration history is incomplete, so check the live
catalog before replaying older versions.

Local checks cover both debt directions, recovery dates, overpayment rejection,
RLS, trash restoration, legacy repayment credit and migration replay. A mobile
browser check in Arabic and English used a hidden wallet and historical expense.
The existing viewer functions already exclude refunded amounts.
