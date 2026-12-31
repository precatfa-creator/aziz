/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The numbers behind the printed financial summary, the year-end review and the
 * Excel export. One calculation feeds all three so they can never disagree.
 *
 * Reports include hidden wallets unless explicitly excluded from totals:
 *   opening + income - spending + outside + starting + unlinked + debtIn - debtOut
 *     + other = closing
 * `spending` is everything that was bought, including what was paid from outside
 * the app (gold, say). No wallet paid for that part, so `outside` adds it back.
 * A wallet opened during the period holds nothing before that day. What it opened
 * with counts as income once, using a report-only opening row if a positive
 * balance has no recorded entry. Negative or filtered openings remain separate.
 * `unlinked` undoes the income and spending rows that belong to no
 * wallet, such as imported history: they happened, but moved no balance here.
 * `other` is whatever is left: transfers with a wallet left out of the total and
 * exchange differences. It is printed rather than hidden.
 */

import type { Expense, Income, Wallet } from '../types.ts';
import {
  CURRENCIES,
  convertAmount,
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
  /** The part of `spending` paid from outside the wallets. */
  outside: number;
  /** Money wallets opened with during the period, with no entry saying its source. */
  starting: number;
  /** Spending minus income on rows that belong to no wallet. */
  unlinked: number;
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
  /** The part of `spending` paid from outside the wallets. */
  outside: number;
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
  /** Every cost paid from outside the wallets, oldest first. */
  outsideExpenses: Expense[];
  excludedWallets: number;
  includesHistory: boolean;
  negativeBalances: { period: string; wallet: Wallet; currency: Currency; balance: number }[];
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

// Visibility only controls the dashboard. The separate opt-out applies everywhere.
export const countsInReport = (wallet: Wallet) => wallet.countInTotal !== false;

// Import labels are hints for review, never sufficient to change accounting.
export const movementLabel = (name: string) => name.split(' / ').some(part =>
  /^(من البطاقة إلى كاش|سحب رصيد|تحويل رصيد|إضافة رصيد|transfer|cash withdrawal|card to cash)$/i.test(part.trim()));

export const OPENING_CATEGORY = 'أرصدة بداية المحافظ / Wallet opening balances';
export const openingLabel = (ar: boolean) => OPENING_CATEGORY.split(' / ')[ar ? 0 : 1];

export const isReportIncome = (i: Income) => !i.isInternalImport && !i.transferId && !i.debtRole;

/** Normalize report rows without changing the ledger or wallet balances. */
export function reportRows(
  input: Pick<ReportInput, 'wallets' | 'incomes' | 'expenses' | 'skipHistorical'>,
) {
  const wallets = new Map(input.wallets.map(w => [w.id, w]));
  const visible = (r: Income | Expense) => {
    const wallet = r.walletId && wallets.get(r.walletId);
    return (!wallet || countsInReport(wallet)) && !(input.skipHistorical && r.isHistorical);
  };
  const openingEntry = new Map<string, Income>();
  for (const i of input.incomes) {
    if (!i.isOpening || !i.walletId) continue;
    const seen = openingEntry.get(i.walletId);
    if (!seen || i.date < seen.date) openingEntry.set(i.walletId, i);
  }
  // An opening entry describes the initial balance, even if edited separately.
  const incomes = input.incomes.filter(visible).flatMap(i => {
    if (!i.isOpening) return [i];
    const w = i.walletId && wallets.get(i.walletId);
    if (!w || !w.initialBalance || openingEntry.get(w.id) !== i) return [];
    return [{ ...i, amount: w.initialBalance, currency: w.currency }];
  });
  const openedOn = new Map<string, string>();
  for (const wallet of input.wallets) {
    const c = wallet.createdAt;
    const created = `${c.getFullYear()}-${String(c.getMonth() + 1).padStart(2, '0')}-${String(c.getDate()).padStart(2, '0')}`;
    const entry = openingEntry.get(wallet.id);
    openedOn.set(wallet.id, entry ? day(entry.date) : created);
  }
  // A restored wallet may have transactions older than its creation timestamp.
  for (const row of [...input.incomes, ...input.expenses]) {
    if (!row.walletId || openingEntry.has(row.walletId)) continue;
    const created = openedOn.get(row.walletId);
    if (created && day(row.date) < created) openedOn.set(row.walletId, day(row.date));
  }

  // Derived only in reports. Never save a ledger transaction or add funds to
  // walletBalance, which already uses the wallet's initialBalance.
  for (const w of input.wallets) {
    if (!countsInReport(w) || openingEntry.has(w.id) || !(w.initialBalance > 0)) continue;
    const row: Income = {
      id: 'opening:' + w.id, walletId: w.id, userId: w.userId, amount: w.initialBalance,
      currency: w.currency, date: openedOn.get(w.id)!, isOpening: true,
      title: w.name, categoryId: OPENING_CATEGORY, categoryName: OPENING_CATEGORY,
      createdAt: w.createdAt, updatedAt: w.updatedAt,
    };
    incomes.push(row);
    openingEntry.set(w.id, row);
  }
  return { incomes, expenses: input.expenses.filter(visible), openingEntry, openedOn };
}

export const isReportSpending = (e: Expense) =>
  isSpending(e) || (!!e.externalSource && !e.isRefunded && !e.transferId && !e.debtRole && e.expenseKind !== 'cash_withdrawal');

/** Income covers the same wallets as reports. Hidden wallet activity
 * stays out of the dashboard feed and spending statistics. */
export function dashboardRows(input: Pick<ReportInput, 'wallets' | 'incomes' | 'expenses' | 'skipHistorical'>) {
  const { incomes, expenses } = reportRows(input);
  const hidden = new Set(input.wallets.filter(w => w.isHidden).map(w => w.id));
  const visible = (r: Income | Expense) => !r.walletId || !hidden.has(r.walletId);
  return {
    earnings: incomes.filter(isReportIncome),
    incomes: incomes.filter(i => visible(i) && i.categoryId !== OPENING_CATEGORY),
    expenses: expenses.filter(visible),
  };
}

export function buildFinanceReport(input: ReportInput): FinanceReport {
  const { rate, today } = input;
  const wallets = input.wallets.filter(countsInReport);
  // Balances include historical activity even when the user hides those flows.
  const { incomes, expenses, openingEntry, openedOn } = reportRows({ ...input, skipHistorical: false });
  const known = new Set(wallets.map((w) => w.id));

  const dates = [...incomes, ...expenses].filter(r => !input.skipHistorical || !r.isHistorical).map((r) => day(r.date)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const from = input.from || dates[0] || today;
  // A year still running is reported up to today, or to its last recorded row.
  const lastRow = dates.filter((d) => !input.to || d <= input.to).at(-1) || '';
  const upToNow = lastRow > today ? lastRow : today;
  const to = input.to && input.to < upToNow ? input.to : upToNow < from ? from : upToNow;

  const inPeriod = (r: { date: string }) => day(r.date) >= from && day(r.date) <= to;
  const flows = (r: { isHistorical?: boolean; date: string }) => inPeriod(r) && !(input.skipHistorical && r.isHistorical);
  // The wallet, not its entry, says how much it opened with and in which currency:
  // the balance is built on the wallet, and the two can be edited apart.
  const opened = wallets.filter((w) => w.initialBalance && openedOn.get(w.id)! >= from && openedOn.get(w.id)! <= to);
  const starting = opened
    .filter((w) => {
      const entry = openingEntry.get(w.id);
      return !entry || !flows(entry) || entry.transferId || entry.debtRole;
    })
    .map((w) => ({ amount: w.initialBalance, currency: w.currency }));
  const earned = incomes.filter(i => flows(i) && isReportIncome(i));
  const isOutside = (e: Expense) => !!e.externalSource && !e.isRefunded;
  const spent = expenses.filter((e) => flows(e) && isReportSpending(e));
  const outside = spent.filter(isOutside);
  const loose = (r: { walletId?: string }) => !r.walletId || !known.has(r.walletId);
  const looseIn = earned.filter(loose);
  const looseOut = spent.filter((e) => loose(e) && !isOutside(e));
  const debtIn = incomes.filter((i) => flows(i) && i.debtRole && !i.transferId && !i.isOpening);
  const debtOut = expenses.filter((e) => flows(e) && e.debtRole && !e.transferId && !e.isRefunded);

  const lyd = (v: number, c: Currency) => convertAmount(v, c, 'LYD', rate);
  const sum = (rows: { amount: number; currency: Currency }[], c: Currency) =>
    rows.reduce((s, r) => (r.currency === c ? s + r.amount : s), 0);
  const sumLyd = (rows: { amount: number; currency: Currency }[]) => rows.reduce((s, r) => s + lyd(r.amount, r.currency), 0);

  const before = (limit: string, inclusive: boolean) => {
    const ok = (r: { date: string }) => (inclusive ? day(r.date) <= limit : day(r.date) < limit);
    return { i: incomes.filter(ok), e: expenses.filter(ok) };
  };
  const totalAt = (w: Wallet, at: { i: Income[]; e: Expense[] }, c: Currency, open: boolean) =>
    walletBalance(w, at.i, at.e, c).total - (!open && c === w.currency ? w.initialBalance : 0);
  const start = before(from, false);
  const end = before(to, true);

  const walletRows = wallets.flatMap((wallet) =>
    walletCurrencies(wallet, incomes, expenses).map((currency) => {
      const opening = totalAt(wallet, start, currency, openedOn.get(wallet.id)! < from);
      const closing = totalAt(wallet, end, currency, openedOn.get(wallet.id)! <= to);
      const mine = (r: { walletId?: string; currency: string; date: string }) =>
        r.walletId === wallet.id && r.currency === currency && inPeriod(r);
      const moneyIn = incomes.filter((i) => mine(i) && !i.isOpening).reduce((s, i) => s + i.amount, 0)
        + (opened.includes(wallet) && currency === wallet.currency ? wallet.initialBalance : 0);
      const moneyOut = expenses
        .filter((e) => mine(e) && !e.isRefunded && e.expenseKind !== 'cash_withdrawal')
        .reduce((s, e) => s + e.amount, 0);
      return { wallet, currency, opening: roundMoney(opening), moneyIn: roundMoney(moneyIn), moneyOut: roundMoney(moneyOut), closing: roundMoney(closing), share: 0 };
    }),
  ).filter((r) => r.opening || r.moneyIn || r.moneyOut || r.closing);
  const held = walletRows.reduce((s, r) => s + Math.max(0, lyd(r.closing, r.currency)), 0);
  for (const r of walletRows) r.share = held > 0 ? Math.max(0, lyd(r.closing, r.currency)) / held : 0;

  const reconcile = (t: Omit<Totals, 'other'>): Totals => {
    const other = t.closing - t.opening - (t.income - t.spending + t.outside + t.starting + t.unlinked + t.debtIn - t.debtOut);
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
      outside: sum(outside, currency),
      starting: sum(starting, currency),
      unlinked: sum(looseOut, currency) - sum(looseIn, currency),
      debtIn: sum(debtIn, currency),
      debtOut: sum(debtOut, currency),
      closing: balances(currency, 'closing'),
    }),
  })).filter((t) => t.opening || t.income || t.spending || t.starting || t.other || t.debtIn || t.debtOut || t.closing);
  const both = (k: 'opening' | 'closing') => CURRENCIES.reduce((s, c) => s + lyd(balances(c, k), c), 0);
  const merged = reconcile({
    opening: both('opening'),
    income: sumLyd(earned),
    spending: sumLyd(spent),
    outside: sumLyd(outside),
    starting: sumLyd(starting),
    unlinked: sumLyd(looseOut) - sumLyd(looseIn),
    debtIn: sumLyd(debtIn),
    debtOut: sumLyd(debtOut),
    closing: both('closing'),
  });

  const months = monthsBetween(from, to);
  const keys = months.length <= MAX_MONTHS ? months : [...new Set(months.map((m) => m.slice(0, 4)))];
  const negativeBalances: FinanceReport['negativeBalances'] = [];
  const buckets = keys.map((key) => {
    const hit = (r: { date: string }) => r.date.startsWith(key);
    const income = sumLyd(earned.filter(hit));
    const spending = sumLyd(spent.filter(hit));
    // '~' sorts after every digit and dash, so this is "up to the end of key".
    const lastDay = `${key}~` < to ? `${key}~` : to;
    const at = before(lastDay, true);
    let closing = 0;
    for (const wallet of wallets) {
      for (const currency of CURRENCIES) {
        const balance = totalAt(wallet, at, currency, openedOn.get(wallet.id)! <= lastDay);
        closing += lyd(balance, currency);
        if (roundMoney(balance) < 0) {
          negativeBalances.push({ period: key, wallet, currency, balance: roundMoney(balance) });
        }
      }
    }
    return { key, income: roundMoney(income), spending: roundMoney(spending), outside: roundMoney(sumLyd(outside.filter(hit))), net: roundMoney(income - spending), closing: roundMoney(closing) };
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
    outsideExpenses: [...outside].sort((a, b) => a.date.localeCompare(b.date)),
    excludedWallets: input.wallets.length - wallets.length,
    includesHistory: !input.skipHistorical,
    negativeBalances,
  };
}
