/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Self-check for the financial summary. Run: npx tsx src/lib/financeReport.check.ts
 * Fixtures only — this never touches a real account.
 */

import assert from 'node:assert';
import { buildFinanceReport, lastMonths, monthsBetween } from './financeReport.ts';

let seq = 0;
const at = new Date('2025-01-01T00:00:00Z');
const w = (id: string, initialBalance: number, extra: object = {}) =>
  ({ id, userId: 'u', name: id, initialBalance, currency: 'LYD', color: 'x', icon: 'x', createdAt: at, updatedAt: at, ...extra }) as any;
const row = (date: string, amount: number, extra: object = {}) =>
  ({ id: `r${++seq}`, userId: 'u', amount, currency: 'LYD', title: 't', date, categoryId: 'food', walletId: 'a', createdAt: at, updatedAt: at, ...extra }) as any;

const wallets = [w('a', 1000), w('b', 0, { currency: 'USD' }), w('hidden', 5000, { isHidden: true }), w('out', 7, { countInTotal: false })];
const incomes = [
  row('2025-12-31T23:59', 100),
  row('2026-01-01T00:01', 500),
  row('2026-03-10', 20, { walletId: 'b', currency: 'USD', transferId: 'x1' }),
  row('2026-04-01', 50, { debtId: 'd', debtRole: 'repayment' }),
  row('2026-05-01', 9999, { walletId: 'hidden' }),
  row('2026-05-02', 1000, { isOpening: true }),
];
const expenses = [
  row('2026-01-15', 200, { categoryId: 'fruit' }),
  row('2026-02-01', 80, { debtId: 'd', debtRole: 'principal' }),
  row('2026-02-02', 60, { expenseKind: 'cash_withdrawal' }),
  row('2026-03-10', 100, { transferId: 'x1' }),
  row('2026-06-01', 5, { walletId: 'b', currency: 'USD', categoryId: 'fun' }),
  row('2026-06-02', 0, { isRefunded: true }),
  row('2026-06-03', 40, { walletId: '', externalSource: 'Gold' }),
  row('2027-01-01', 30),
];
const categories = [{ id: 'food' }, { id: 'fruit', parentId: 'food' }, { id: 'fun' }];
const base = { wallets, incomes, expenses, categories, rate: 5, today: '2027-01-02' };
const r = buildFinanceReport({ ...base, from: '2026-01-01', to: '2026-12-31' });

for (const t of [...r.byCurrency, r.merged])
  assert.ok(Math.abs(t.opening + t.income - t.spending + t.debtIn - t.debtOut + t.other - t.closing) < 0.011, 'does not reconcile');
const lyd = r.byCurrency.find((t) => t.currency === 'LYD')!;
assert.deepStrictEqual([lyd.opening, lyd.income, lyd.spending, lyd.debtIn, lyd.debtOut, lyd.other, lyd.closing], [1100, 500, 200, 50, 80, -100, 1270]);
assert.strictEqual(r.merged.spending, 200 + 5 * 5, 'dollars convert at the rate');
assert.strictEqual(r.merged.closing, 1270 + 15 * 5, 'hidden and opted-out wallets stay out of the total');
assert.strictEqual(r.excludedWallets, 2);
for (const x of r.wallets) assert.strictEqual(x.opening + x.moneyIn - x.moneyOut, x.closing, `${x.wallet.id} does not reconcile`);
assert.ok(Math.abs(r.wallets.reduce((s, x) => s + x.share, 0) - 1) < 1e-9);

assert.strictEqual(r.buckets.length, 12);
assert.strictEqual(r.buckets.reduce((s, b) => s + b.income, 0), r.merged.income);
assert.strictEqual(r.buckets.reduce((s, b) => s + b.spending, 0), r.merged.spending);
assert.strictEqual(r.buckets.at(-1)!.closing, r.merged.closing, 'the last month ends on the closing balance');
assert.deepStrictEqual(r.categories.map((c) => [c.id, c.amount]), [['food', 200], ['fun', 25]], 'a subcategory counts under its parent');

// The year being printed on its own last day, and a year with nothing in it.
assert.strictEqual(buildFinanceReport({ ...base, today: '2026-12-31', from: '2026-01-01', to: '2026-12-31' }).to, '2026-12-31');
assert.strictEqual(buildFinanceReport({ ...base, today: '2026-03-15', expenses: [], incomes: [], from: '2026-01-01', to: '2026-12-31' }).buckets.length, 3);
// More than two years of history falls back to one column per year.
assert.deepStrictEqual(buildFinanceReport({ ...base, incomes: [row('2023-05-01', 1), ...incomes], from: '', to: '' }).buckets.map((b) => b.key), ['2023', '2024', '2025', '2026', '2027']);
assert.strictEqual(buildFinanceReport({ ...base, incomes: [row('2026-02-01', 7, { isHistorical: true })], from: '2026-01-01', to: '2026-12-31', skipHistorical: true }).merged.income, 0);

// The dashboard chart must cross a new year: it used to stop at 2026.
assert.deepStrictEqual(lastMonths('2027-01-01', 5), ['2026-09', '2026-10', '2026-11', '2026-12', '2027-01']);
assert.deepStrictEqual(monthsBetween('2026-11-20', '2027-01-01'), ['2026-11', '2026-12', '2027-01']);

console.log('financeReport.check: ok');
