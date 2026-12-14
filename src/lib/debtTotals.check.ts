/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Self-check for the debt arithmetic used by the debt screen and the dashboard.
 * Run: npx tsx src/lib/debtTotals.check.ts
 */

import assert from 'node:assert';
import {
  debtRepaid,
  debtRepaymentCount,
  debtSummary,
  debtTotals,
  isDebtOverdue,
  localDateString,
} from './debtTotals.ts';

const row = (amount: number, extra: object = {}) =>
  ({
    id: `r${amount}${JSON.stringify(extra)}`,
    userId: 'u1',
    amount,
    currency: 'LYD',
    title: 'x',
    date: '2026-12-14',
    categoryId: 'c1',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...extra,
  }) as any;

const debt = (extra: object = {}) =>
  ({
    id: 'd1',
    userId: 'u1',
    direction: 'owed_to_me',
    person: 'Ali',
    amount: 1000,
    currency: 'LYD',
    status: 'open',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...extra,
  }) as any;

// Lending 1000, then getting 200 back: the principal row does not settle it, the
// repayment does.
{
  const d = debt();
  const incomes = [row(200, { debtId: 'd1', debtRole: 'repayment' })];
  const expenses = [row(1000, { debtId: 'd1', debtRole: 'principal' })];
  assert.deepStrictEqual(debtTotals(d, incomes, expenses), {
    principal: 1000,
    repaid: 200,
    remaining: 800,
  });
  assert.strictEqual(debtRepaid(d, incomes, expenses), 200);
  assert.strictEqual(debtRepaymentCount(d, incomes, expenses), 1);
}

// Borrowing 500, then paying 100: the expense is the repayment, the income is
// the principal. The other table's rows never count.
{
  const d = debt({ direction: 'i_owe', currency: 'USD', amount: 500 });
  const incomes = [row(500, { debtId: 'd1', debtRole: 'principal', currency: 'USD' })];
  const expenses = [row(100, { debtId: 'd1', debtRole: 'repayment', currency: 'USD' })];
  assert.deepStrictEqual(debtTotals(d, incomes, expenses), {
    principal: 500,
    repaid: 100,
    remaining: 400,
  });
}

// An unrelated row with the same amount/id shape must not be counted.
{
  const d = debt();
  const incomes = [row(200, { debtId: 'other', debtRole: 'repayment' }), row(50, { debtId: 'd1' })];
  assert.strictEqual(debtRepaid(d, incomes, []), 0);
}

// Overpayment clamps at zero instead of showing a negative balance.
{
  const d = debt({ amount: 100 });
  const incomes = [row(150, { debtId: 'd1', debtRole: 'repayment' })];
  assert.strictEqual(debtTotals(d, incomes, []).remaining, 0);
}

// Overdue is an open debt whose local due date is before today. Settled or
// undated debts are not overdue, and a due date later today is not overdue.
{
  const today = localDateString(new Date(2026, 6, 1));
  assert.strictEqual(isDebtOverdue(debt({ dueDate: '2026-01-01' }), today), true);
  assert.strictEqual(isDebtOverdue(debt({ dueDate: '2099-01-01' }), today), false);
  assert.strictEqual(isDebtOverdue(debt({ dueDate: '2026-01-01', status: 'settled' }), today), false);
  assert.strictEqual(isDebtOverdue(debt({ dueDate: '2026-01-01', status: 'written_off' }), today), false);
  assert.strictEqual(isDebtOverdue(debt({}), today), false);
  assert.strictEqual(isDebtOverdue(debt({ dueDate: today }), today), false);
  assert.strictEqual(isDebtOverdue(debt({ dueDate: '2026-01-01T10:00:00' }), today), true);
}

// Summary keeps currencies separate, skips closed debts, and counts overdue
// open debts only.
{
  const debts = [
    debt({ id: 'a', amount: 1000, dueDate: '2026-01-01' }),
    debt({ id: 'b', amount: 400, currency: 'USD' }),
    debt({ id: 'c', direction: 'i_owe', amount: 250 }),
    debt({ id: 'd', amount: 900, status: 'settled', dueDate: '2026-01-01' }),
    debt({ id: 'e', amount: 700, status: 'written_off' }),
  ];
  const incomes = [
    row(300, { debtId: 'a', debtRole: 'repayment' }),
    row(100, { debtId: 'b', debtRole: 'repayment', currency: 'USD' }),
    row(250, { debtId: 'c', debtRole: 'principal' }),
    row(900, { debtId: 'd', debtRole: 'repayment' }),
  ];
  const expenses = [row(250, { debtId: 'c', debtRole: 'repayment' })];

  assert.deepStrictEqual(debtSummary(debts, incomes, expenses, '2026-07-01'), {
    owedToMe: { LYD: 700, USD: 300 },
    iOwe: { LYD: 0, USD: 0 },
    // c is fully repaid (250 - 250) but still open; the DB trigger settles it.
    openCount: 3,
    overdueCount: 1,
  });
}

assert.equal(debtTotals(debt({ amount: 100, legacyRepaid: 40 }), [], []).remaining, 60);

console.log('debtTotals.check.ts: all assertions passed');
