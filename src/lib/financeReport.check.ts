/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Self-check for the financial summary. Run: npx tsx src/lib/financeReport.check.ts
 * Fixtures only — this never touches a real account.
 */

import assert from 'node:assert';
import { dashboardRows, buildFinanceReport, lastMonths, monthsBetween, reportRows } from './financeReport.ts';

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
  row('2026-05-01', 9999, { walletId: 'out' }),
  row('2025-01-01', 1000, { isOpening: true }),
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
  assert.ok(Math.abs(t.opening + t.income - t.spending + t.outside + t.starting + t.unlinked + t.debtIn - t.debtOut + t.other - t.closing) < 0.011, 'does not reconcile');
const lyd = r.byCurrency.find((t) => t.currency === 'LYD')!;
assert.deepStrictEqual([lyd.opening, lyd.income, lyd.spending, lyd.outside, lyd.debtIn, lyd.debtOut, lyd.other, lyd.closing], [6100, 500, 240, 40, 50, 80, -100, 6270]);
assert.strictEqual(r.merged.spending, 240 + 5 * 5, 'dollars convert at the rate, and gold counts as spending');
assert.deepStrictEqual(r.outsideExpenses.map((e) => e.externalSource), ['Gold']);
assert.strictEqual(r.buckets[5].outside, 40);
assert.strictEqual(r.merged.closing, 6270 + 15 * 5, 'hidden wallets count unless explicitly excluded');
assert.strictEqual(r.excludedWallets, 1);
for (const x of r.wallets) assert.strictEqual(x.opening + x.moneyIn - x.moneyOut, x.closing, `${x.wallet.id} does not reconcile`);
assert.ok(Math.abs(r.wallets.reduce((s, x) => s + x.share, 0) - 1) < 1e-9);

assert.strictEqual(r.buckets.length, 12);
assert.strictEqual(r.buckets.reduce((s, b) => s + b.income, 0), r.merged.income);
assert.strictEqual(r.buckets.reduce((s, b) => s + b.spending, 0), r.merged.spending);
assert.strictEqual(r.buckets.at(-1)!.closing, r.merged.closing, 'the last month ends on the closing balance');
assert.deepStrictEqual(r.categories.map((c) => [c.id, c.amount]), [['food', 240], ['fun', 25]], 'a subcategory counts under its parent');

// The year being printed on its own last day, and a year with nothing in it.
assert.strictEqual(buildFinanceReport({ ...base, today: '2026-12-31', from: '2026-01-01', to: '2026-12-31' }).to, '2026-12-31');
assert.strictEqual(buildFinanceReport({ ...base, today: '2026-03-15', expenses: [], incomes: [], from: '2026-01-01', to: '2026-12-31' }).buckets.length, 3);
// More than two years of history falls back to one column per year.
assert.deepStrictEqual(buildFinanceReport({ ...base, incomes: [row('2023-05-01', 1), ...incomes], from: '', to: '' }).buckets.map((b) => b.key), ['2023', '2024', '2025', '2026', '2027']);
assert.strictEqual(buildFinanceReport({ ...base, incomes: [row('2026-02-01', 7, { isHistorical: true })], from: '2026-01-01', to: '2026-12-31', skipHistorical: true }).merged.income, 0);

// The dashboard still hides a wallet. Its report rows and totals stay identical.
{
  const input = {
    ...base, from: '2026-01-01', to: '2026-12-31',
    incomes: [...incomes, row('2026-05-01', 300, { walletId: 'hidden' })],
    expenses: [...expenses, row('2026-06-01', 5400, { walletId: 'hidden' })],
  };
  const visible = { ...input, wallets: wallets.map(w => ({ ...w, isHidden: false })) };
  const hidden = buildFinanceReport(input);
  const shown = buildFinanceReport(visible);
  assert.deepStrictEqual(reportRows(input), reportRows(visible));
  assert.deepStrictEqual(hidden.merged, shown.merged);
  assert.deepStrictEqual(hidden.buckets, shown.buckets);
  assert.deepStrictEqual(hidden.categories, shown.categories);
  assert.strictEqual(hidden.merged.income, 800);
  assert.strictEqual(hidden.merged.spending, 5665);
  assert.strictEqual(hidden.wallets.find(x => x.wallet.id === 'hidden')?.closing, -100);
  assert.strictEqual(hidden.negativeBalances[0].balance, -100);
  assert.ok(!hidden.wallets.some(x => x.wallet.id === 'out'));
  const dashboard = dashboardRows(input);
  assert.deepStrictEqual(dashboard.earnings, dashboardRows(visible).earnings);
  assert.equal(dashboard.earnings.filter(r => r.date.startsWith('2026')).reduce((v,r) => v + r.amount,0), hidden.merged.income);
  assert.ok(!dashboard.earnings.some(r => r.walletId === 'out'));
  assert.ok(![...dashboard.incomes, ...dashboard.expenses].some(x => x.walletId === 'hidden'));
}

// The dashboard chart must cross a new year: it used to stop at 2026.
assert.deepStrictEqual(lastMonths('2027-01-01', 5), ['2026-09', '2026-10', '2026-11', '2026-12', '2027-01']);
assert.deepStrictEqual(monthsBetween('2026-11-20', '2027-01-01'), ['2026-11', '2026-12', '2027-01']);

// A new card each month, opened with the salary: the salary is income in its own
// month, and the card holds nothing before it exists.
{
  const made = (id: string, amount: number, on: string, extra: object = {}) => w(id, amount, { createdAt: new Date(`${on}T12:00:00Z`), ...extra });
  const p = buildFinanceReport({
    wallets: [made('may', 2500, '2026-05-01'), made('jun', 3000, '2026-06-10'), made('usd', 50, '2026-06-11', { currency: 'USD' }), made('cash', 400, '2026-07-20'), made('next', 9000, '2027-01-01')],
    incomes: [
      row('2026-05-01', 2500, { walletId: 'may', isOpening: true, categoryId: 'pay' }),
      row('2026-06-10', 3000, { walletId: 'jun', isOpening: true, categoryId: 'pay' }),
      // Entered in the wrong currency: the wallet says dollars.
      row('2026-06-11', 50, { walletId: 'usd', isOpening: true, categoryId: 'gift' }),
      row('2027-01-01', 9000, { walletId: 'next', isOpening: true, categoryId: 'pay' }),
      row('2026-02-01', 100, { walletId: '', isHistorical: true, categoryId: 'pay' }),
    ],
    expenses: [
      row('2026-05-20', 500, { walletId: 'may' }),
      row('2026-07-02', 150, { walletId: 'cash' }),
      row('2026-02-03', 700, { walletId: '', isHistorical: true }),
      row('2026-06-17', 14000, { walletId: '', externalSource: 'Gold', categoryId: 'wedding' }),
      row('2026-06-17', 1000, { walletId: 'jun', categoryId: 'wedding' }),
    ],
    categories: [{ id: 'pay' }, { id: 'gift' }, { id: 'wedding' }, { id: 'food' }], rate: 10, today: '2027-01-02', from: '2026-01-01', to: '2026-12-31',
  });
  const t = p.merged;
  assert.deepStrictEqual(
    [t.opening, t.income, t.spending, t.outside, t.starting, t.unlinked, t.other, t.closing],
    [0, 2500 + 3000 + 500 + 100 + 400, 500 + 150 + 700 + 15000, 14000, 0, 600, 0, 4750],
  );
  assert.deepStrictEqual(p.incomeCategories.map((c) => c.amount), [5600, 500, 400]);
  assert.strictEqual(p.categories[0].amount, 15000, 'gold and wallet money add up in one category');
  assert.deepStrictEqual(p.buckets.slice(0, 7).map((b) => b.closing), [0, 0, 0, 0, 2000, 4500, 4750]);
  assert.strictEqual(p.wallets.find((x) => x.wallet.id === 'may')!.opening, 0);
  // The year after: those wallets now start with what was left in them.
  const y = buildFinanceReport({ wallets: [made('may', 2500, '2026-05-01')], incomes: [row('2026-05-01', 2500, { walletId: 'may', isOpening: true })], expenses: [row('2027-01-02', 5, { walletId: 'may' })], categories: [], rate: 10, today: '2027-01-02', from: '2027-01-01', to: '2027-12-31' });
  assert.deepStrictEqual([y.merged.opening, y.merged.income, y.merged.closing], [2500, 0, 2495]);
}

// Duplicate opening rows cannot inflate earnings. Hiding imports changes
// reported income but leaves the money in the wallet.
{
  const inputs = {
    ...base, wallets: [w('a', 50, { currency: 'USD' })],
    incomes: [row('2026-01-02', 55, { isOpening: true, isHistorical: true }), row('2026-01-03', 50, { isOpening: true })],
    expenses: [row('2026-02-01', 25, { isRefunded: true, externalSource: 'Gold', walletId: '' })],
    from: '2026-01-01', to: '2026-12-31',
  };
  const full = buildFinanceReport(inputs).merged;
  const filtered = buildFinanceReport({ ...inputs, skipHistorical: true }).merged;
  assert.deepStrictEqual([full.income, full.spending, full.closing], [250, 0, 250]);
  assert.deepStrictEqual([filtered.income, filtered.starting, filtered.closing], [0, 250, 250]);
}


// Report-only openings, including restored wallets, are not imported transactions.
{
  const cash = w('a', 100, {createdAt:new Date('2026-03-01T12:00:00Z')});
  const imported = { isHistorical: true, walletId: '' };
  const input = {
    ...base, from:'2026-01-01', to:'2026-12-31', wallets:[cash],
    incomes: [row('2026-01-02', 40, imported), row('2026-01-04', 10, {...imported, isInternalImport:true})],
    expenses: [row('2026-01-02', 50, imported), row('2026-01-04', 10, {...imported, isInternalImport:true}), row('2026-02-01', 20)],
  };
  const full = buildFinanceReport(input);
  const hidden = buildFinanceReport({...input, skipHistorical:true});
  assert.deepStrictEqual([full.merged.income,full.merged.spending,full.merged.closing,full.merged.other], [140,70,80,0]);
  assert.deepStrictEqual([hidden.merged.income,hidden.merged.spending,hidden.merged.closing,hidden.merged.other], [100,20,80,0]);
  assert.equal(full.buckets[1].income,100);
  for (const skipHistorical of [true, false]) {
    const dash = dashboardRows({ ...input, skipHistorical });
    assert.equal(dash.earnings.reduce((sum,i) => sum + i.amount,0), (skipHistorical ? hidden : full).merged.income);
    assert.ok(!dash.incomes.some(i => i.isOpening));
  }
  assert.equal(hidden.topExpenses.length,1);
  assert.equal(reportRows(input).incomes.length,3);
  assert.equal(input.incomes.length,2);
  assert.equal(buildFinanceReport({...input,from:'2027-01-01',to:'2027-12-31'}).merged.income,0);
  const marked = buildFinanceReport({...input, expenses:input.expenses.map(e => e.isHistorical ? {...e,isInternalImport:true} : e)});
  assert.deepStrictEqual([marked.merged.income,marked.merged.spending,marked.merged.closing], [140,20,80]);
}

console.log('financeReport.check: ok');
