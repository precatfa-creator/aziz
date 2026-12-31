/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The numbers behind the printed financial summary, the year-end review and the
 * Excel export. One calculation feeds all three so they can never disagree.
 *
 * It covers the wallets that count in the dashboard total, and it reconciles:
 *   opening + income - spending + debtIn - debtOut + other = closing
 * `other` is whatever moved the balance without being any of those: transfers
 * with a wallet left out of the total, exchange differences, rows whose wallet
 * was deleted. It is printed rather than hidden.
 */

import type { Expense, Income, Wallet } from '../types.ts';
import {
  CURRENCIES,
  convertAmount,
  countsInTotal,
  isEarning,
  isSpending,
  roundMoney,
  walletBalance,
  walletCurrencies,
  type Currency,
} from './walletBalance.ts';

export interface Totals {
  opening: number;
  income: number;
  spending: number;
  debtIn: number;
  debtOut: number;
  other: number;
  closing: number;
}

export interface Bucket {
  /** YYYY-MM, or YYYY when the period is too long for monthly columns. */
  key: string;
  income: number;
  spending: number;
  net: number;
  /** Balance of every counted wallet at the end of the bucket. */
  closing: number;
}

export interface CategoryTotal {
  /** Top-level category id, or the row's own label when it has no category. */
  id: string;
  amount: number;
  /** 0..1 of all spending. */
  share: number;
  count: number;
}

export interface WalletRow {
  wallet: Wallet;
  currency: Currency;
  opening: number;
  moneyIn: number;
  moneyOut: number;
  closing: number;
  /** 0..1 of the money held; 0 for an empty or negative balance. */
  share: number;
}

export interface FinanceReport {
  /** First and last day covered, YYYY-MM-DD. */
  from: string;
  to: string;
  /** Per currency, in that currency. Only currencies actually in use. */
  byCurrency: (Totals & { currency: Currency })[];
  /** Everything in LYD, at the rate passed in. */
  merged: Totals;
  buckets: Bucket[];
  categories: CategoryTotal[];
  incomeCategories: CategoryTotal[];
  wallets: WalletRow[];
  topExpenses: Expense[];
  excludedWallets: number;
}

export interface ReportInput {
  wallets: Wallet[];
  incomes: Income[];
  expenses: Expense[];
  /** Maps a category to its top-level parent. */
  categories: { id: string; parentId?: string | null }[];
  /** YYYY-MM-DD, inclusive; '' for no limit. */
  from: string;
  to: string;
  /** LYD per USD. */
  rate: number;
  /** YYYY-MM-DD, local. */
  today: string;
  /** Leave imported rows out of income and spending, as the reports toggle does. */
  skipHistorical?: boolean;
}

const MAX_MONTHS = 24;
const day = (d: string) => d.slice(0, 10);

/** Every YYYY-MM from `a` to `b`, inclusive. */
export function monthsBetween(a: string, b: string): string[] {
  const out: string[] = [];
  let [y, m] = a.split('-').map(Number);
  const [ey, em] = b.split('-').map(Number);
  while (y < ey || (y === ey && m <= em)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    if (++m > 12) { m = 1; y++; }
  }
  return out;
}

/** The `n` calendar months ending with the one `today` (YYYY-MM-DD) is in. */
export function lastMonths(today: string, n: number): string[] {
  const [y, m] = today.split('-').map(Number);
  const start = y * 12 + (m - 1) - (n - 1);
  return monthsBetween(`${Math.floor(start / 12)}-${String((start % 12) + 1).padStart(2, '0')}`, today);
}

export function buildFinanceReport(input: ReportInput): FinanceReport {
  const { rate, today } = input;
  const wallets = input.wallets.filter(countsInTotal);
  const excluded = new Set(input.wallets.filter((w) => !countsInTotal(w)).map((w) => w.id));
  const kept = (r: { walletId?: string }) => !r.walletId || !excluded.has(r.walletId);
  const incomes = input.incomes.filter(kept);
  const expenses = input.expenses.filter(kept);

  const dates = [...incomes, ...expenses].map((r) => day(r.date)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const from = input.from || dates[0] || today;
  // A year still running is reported up to today, or to its last recorded row.
  const lastRow = dates.filter((d) => !input.to || d <= input.to).at(-1) || '';
  const upToNow = lastRow > today ? lastRow : today;
  const to = input.to && input.to < upToNow ? input.to : upToNow < from ? from : upToNow;

  const inPeriod = (r: { date: string }) => day(r.date) >= from && day(r.date) <= to;
  const flows = (r: { isHistorical?: boolean; date: string }) => inPeriod(r) && !(input.skipHistorical && r.isHistorical);
  const earned = incomes.filter((i) => flows(i) && isEarning(i));
  const spent = expenses.filter((e) => flows(e) && isSpending(e));
  const debtIn = incomes.filter((i) => inPeriod(i) && i.debtRole && !i.transferId && !i.isOpening);
  const debtOut = expenses.filter((e) => inPeriod(e) && e.debtRole && !e.transferId && !e.isRefunded);

  const lyd = (v: number, c: Currency) => convertAmount(v, c, 'LYD', rate);
  const sum = (rows: { amount: number; currency: Currency }[], c: Currency) =>
    rows.reduce((s, r) => (r.currency === c ? s + r.amount : s), 0);
  const sumLyd = (rows: { amount: number; currency: Currency }[]) => rows.reduce((s, r) => s + lyd(r.amount, r.currency), 0);

  const before = (limit: string, inclusive: boolean) => {
    const ok = (r: { date: string }) => (inclusive ? day(r.date) <= limit : day(r.date) < limit);
    return { i: incomes.filter(ok), e: expenses.filter(ok) };
  };
  const start = before(from, false);
  const end = before(to, true);

  const walletRows = wallets.flatMap((wallet) =>
    walletCurrencies(wallet, incomes, expenses).map((currency) => {
      const opening = walletBalance(wallet, start.i, start.e, currency).total;
      const closing = walletBalance(wallet, end.i, end.e, currency).total;
      const mine = (r: { walletId?: string; currency: string; date: string }) =>
        r.walletId === wallet.id && r.currency === currency && inPeriod(r);
      const moneyIn = incomes.filter((i) => mine(i) && !i.isOpening).reduce((s, i) => s + i.amount, 0);
      const moneyOut = expenses
        .filter((e) => mine(e) && !e.isRefunded && e.expenseKind !== 'cash_withdrawal')
        .reduce((s, e) => s + e.amount, 0);
      return { wallet, currency, opening: roundMoney(opening), moneyIn: roundMoney(moneyIn), moneyOut: roundMoney(moneyOut), closing: roundMoney(closing), share: 0 };
    }),
  ).filter((r) => r.opening || r.moneyIn || r.moneyOut || r.closing);
  const held = walletRows.reduce((s, r) => s + Math.max(0, lyd(r.closing, r.currency)), 0);
  for (const r of walletRows) r.share = held > 0 ? Math.max(0, lyd(r.closing, r.currency)) / held : 0;

  const reconcile = (t: Omit<Totals, 'other'>): Totals => {
    const other = t.closing - t.opening - (t.income - t.spending + t.debtIn - t.debtOut);
    const all = { ...t, other };
    return Object.fromEntries(Object.entries(all).map(([k, v]) => [k, roundMoney(v)])) as unknown as Totals;
  };
  const balances = (c: Currency, k: 'opening' | 'closing') => walletRows.reduce((s, r) => (r.currency === c ? s + r[k] : s), 0);
  const byCurrency = CURRENCIES.map((currency) => ({
    currency,
    ...reconcile({
      opening: balances(currency, 'opening'),
      income: sum(earned, currency),
      spending: sum(spent, currency),
      debtIn: sum(debtIn, currency),
      debtOut: sum(debtOut, currency),
      closing: balances(currency, 'closing'),
    }),
  })).filter((t) => t.opening || t.income || t.spending || t.debtIn || t.debtOut || t.closing);
  const both = (k: 'opening' | 'closing') => CURRENCIES.reduce((s, c) => s + lyd(balances(c, k), c), 0);
  const merged = reconcile({
    opening: both('opening'),
    income: sumLyd(earned),
    spending: sumLyd(spent),
    debtIn: sumLyd(debtIn),
    debtOut: sumLyd(debtOut),
    closing: both('closing'),
  });

  const months = monthsBetween(from, to);
  const keys = months.length <= MAX_MONTHS ? months : [...new Set(months.map((m) => m.slice(0, 4)))];
  const buckets = keys.map((key) => {
    const hit = (r: { date: string }) => r.date.startsWith(key);
    const income = sumLyd(earned.filter(hit));
    const spending = sumLyd(spent.filter(hit));
    // '~' sorts after every digit and dash, so this is "up to the end of key".
    const lastDay = `${key}~` < to ? `${key}~` : to;
    const at = before(lastDay, true);
    const closing = wallets.reduce(
      (s, w) => s + CURRENCIES.reduce((n, c) => n + lyd(walletBalance(w, at.i, at.e, c).total, c), 0),
      0,
    );
    return { key, income: roundMoney(income), spending: roundMoney(spending), net: roundMoney(income - spending), closing: roundMoney(closing) };
  });

  const parentOf = new Map(input.categories.map((c) => [c.id, c.parentId || c.id]));
  const group = (rows: (Income | Expense)[]): CategoryTotal[] => {
    const map = new Map<string, { amount: number; count: number }>();
    for (const r of rows) {
      const id = parentOf.get(r.categoryId) ?? (r.categoryName || '');
      const g = map.get(id) ?? { amount: 0, count: 0 };
      g.amount += lyd(r.amount, r.currency);
      g.count += 1;
      map.set(id, g);
    }
    const total = [...map.values()].reduce((s, g) => s + g.amount, 0);
    return [...map]
      .map(([id, g]) => ({ id, amount: roundMoney(g.amount), count: g.count, share: total > 0 ? g.amount / total : 0 }))
      .filter((g) => g.amount > 0)
      .sort((a, b) => b.amount - a.amount);
  };

  return {
    from,
    to,
    byCurrency,
    merged,
    buckets,
    categories: group(spent),
    incomeCategories: group(earned),
    wallets: walletRows,
    topExpenses: [...spent].sort((a, b) => lyd(b.amount, b.currency) - lyd(a.amount, a.currency)).slice(0, 10),
    excludedWallets: excluded.size,
  };
}
