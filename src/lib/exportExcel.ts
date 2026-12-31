/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The Excel workbook: every transaction, then the monthly, category and wallet
 * totals the printed report shows. Amounts and dates are real numbers and
 * dates, so Excel can sort, filter and sum them.
 */

import type { Category, Expense, Income, Wallet } from '../types.ts';
import { movementLabel, OPENING_CATEGORY, openingLabel } from './financeReport.ts';
import type { FinanceReport } from './financeReport.ts';
import { isSpending } from './walletBalance.ts';

type Cell = { v: string | number; t: 's' | 'n'; z?: string };
const MONEY = '#,##0.00';
const text = (v: string): Cell => ({ v, t: 's' });
const money = (v: number): Cell => ({ v, t: 'n', z: MONEY });

/** YYYY-MM-DD[THH:mm] as an Excel serial date, free of time zones. */
export function excelDate(d: string): Cell {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(d);
  if (!m) return text(d);
  const [, y, mo, da, h, mi] = m;
  const serial = Date.UTC(+y, +mo - 1, +da, +(h ?? 0), +(mi ?? 0)) / 86400000 + 25569;
  return { v: serial, t: 'n', z: h ? 'yyyy-mm-dd hh:mm' : 'yyyy-mm-dd' };
}

const half = (name: string, ar: boolean) => name.split(' / ')[ar ? 0 : 1] || name;

export interface ExcelInput {
  incomes: Income[];
  expenses: Expense[];
  wallets: Wallet[];
  categories: Category[];
  report: FinanceReport;
  ar: boolean;
}

/** Sheet name, header row, data rows. Pure, so the check can read it. */
export function buildSheets({ incomes, expenses, wallets, categories, report, ar }: ExcelInput): { name: string; rows: Cell[][] }[] {
  const L = (a: string, e: string) => (ar ? a : e);
  const category = (id: string, fallback = '') => {
    if (id === OPENING_CATEGORY) return openingLabel(ar);
    const c = categories.find((x) => x.id === id);
    return c ? half(c.name, ar) : fallback;
  };
  const walletName = (id?: string) => wallets.find((w) => w.id === id)?.name ?? '';
  const debt = L('دين', 'Debt');
  const kind = (r: Income | Expense, income: boolean) => {
    if (r.isInternalImport) return L('تحويل داخلي مستورد', 'Imported internal transfer');
    if (r.categoryId === OPENING_CATEGORY) return L('رصيد بداية محسوب كدخل', 'Opening balance counted as income');
    if (income) return (r as Income).isOpening ? L('دخل (رصيد بداية محفظة)', 'Income (wallet starting money)') : r.transferId ? L('تحويل وارد', 'Transfer in') : r.debtRole ? debt : L('دخل', 'Income');
    const e = r as Expense;
    if (e.isRefunded) return L('مسترجع', 'Refunded');
    if (e.transferId) return L('تحويل صادر', 'Transfer out');
    if (e.debtRole) return debt;
    if (e.externalSource) return L(`مصروف من خارج المحافظ (${e.externalSource})`, `Expense paid outside wallets (${e.externalSource})`);
    return isSpending(e) ? L('مصروف', 'Expense') : L('سحب نقدي', 'Cash withdrawal');
  };

  // Old imports lack transfer IDs. Labels can also describe genuine payments,
  // so flag them for review without silently reclassifying them.
  const review = (r: Income | Expense) => {
    if (!r.isHistorical || r.transferId || r.debtRole || r.isInternalImport) return '';
    const label = category(r.categoryId, r.categoryName).trim();
    return movementLabel(label)
      ? L('راجع الحركة المستوردة', 'Review imported movement') : '';
  };
  const all = [
    ...incomes.map((r) => ({ r: r as Income | Expense, income: true })),
    ...expenses.map((r) => ({ r: r as Income | Expense, income: false })),
  ].sort((a, b) => a.r.date.localeCompare(b.r.date) || a.r.createdAt.getTime() - b.r.createdAt.getTime());

  return [
    {
      name: L('المعاملات', 'Transactions'),
      rows: [
        [L('التاريخ', 'Date'), L('النوع', 'Type'), L('العنوان', 'Title'), L('وارد', 'In'), L('صادر', 'Out'), L('العملة', 'Currency'), L('المحفظة', 'Wallet'), L('التصنيف', 'Category'), L('الملاحظات', 'Notes'), L('مراجعة', 'Review'), L('مستورد', 'Imported')].map(text),
        ...all.map(({ r, income }) => [
          excelDate(r.date),
          text(kind(r, income)),
          text(r.title),
          income ? money(r.amount) : text(''),
          income ? text('') : money(r.amount),
          text(r.currency),
          text(walletName(r.walletId)),
          text(category(r.categoryId, r.categoryName)),
          text(r.notes || ''),
          text(review(r)),
          text(r.isHistorical ? L('نعم', 'Yes') : ''),
        ]),
      ],
    },
    {
      name: L('حسب الفترة', 'By period'),
      rows: [
        [L('الفترة', 'Period'), L('الدخل (LYD)', 'Income (LYD)'), L('المصروف (LYD)', 'Spending (LYD)'), L('منه من خارج المحافظ (LYD)', 'Of it paid outside wallets (LYD)'), L('الصافي (LYD)', 'Net (LYD)'), L('الرصيد (LYD)', 'Balance (LYD)')].map(text),
        ...report.buckets.map((b) => [text(b.key), money(b.income), money(b.spending), money(b.outside), money(b.net), money(b.closing)]),
      ],
    },
    {
      name: L('حسب التصنيف', 'By category'),
      rows: [
        [L('النوع', 'Type'), L('التصنيف', 'Category'), L('العدد', 'Count'), L('المبلغ (LYD)', 'Amount (LYD)'), L('النسبة', 'Share')].map(text),
        ...([[L('مصروف', 'Expense'), report.categories], [L('دخل', 'Income'), report.incomeCategories]] as const).flatMap(([type, rows]) =>
          rows.map((c) => [text(type), text(category(c.id, c.id) || L('بدون تصنيف', 'Uncategorised')), { v: c.count, t: 'n' } as Cell, money(c.amount), { v: c.share, t: 'n', z: '0.0%' } as Cell]),
        ),
      ],
    },
    {
      name: L('المحافظ', 'Wallets'),
      rows: [
        [L('المحفظة', 'Wallet'), L('العملة', 'Currency'), L('الافتتاحي', 'Opening'), L('دخل إليها', 'Money in'), L('خرج منها', 'Money out'), L('الختامي', 'Closing')].map(text),
        ...report.wallets.map((w) => [text(w.wallet.name), text(w.currency), money(w.opening), money(w.moneyIn), money(w.moneyOut), money(w.closing)]),
      ],
    },
    {
      name: L('تسوية الرصيد', 'Reconciliation'),
      rows: [
        [L('البند', 'Item'), L('المبلغ بالدينار', 'Amount (LYD)')].map(text),
        [text(L('الرصيد الافتتاحي', 'Opening balance')), money(report.merged.opening)],
        [text(L('الدخل', 'Income')), money(report.merged.income)],
        [text(L('المصروف', 'Spending')), money(-report.merged.spending)],
        [text(L('منه مدفوع من خارج المحافظ', 'Paid outside wallets')), money(report.merged.outside)],
        [text(L('أرصدة بداية غير محسوبة ضمن الدخل', 'Starting balances excluded from income')), money(report.merged.starting)],
        [text(L('تسوية العمليات غير المرتبطة بمحفظة', 'Adjustment for entries without a wallet')), money(report.merged.unlinked)],
        [text(L('وارد من الديون', 'Received through debts')), money(report.merged.debtIn)],
        [text(L('صادر للديون', 'Paid through debts')), money(-report.merged.debtOut)],
        [text(L('تحويلات وفروق أخرى', 'Transfers and other differences')), money(report.merged.other)],
        [text(L('الرصيد الختامي', 'Closing balance')), money(report.merged.closing)],
        [text(L('المعاملات المستوردة', 'Imported transactions')), text(report.includesHistory ? L('مشمولة', 'Included') : L('مستبعدة', 'Excluded'))],
      ],
    },
    ...(report.negativeBalances.length ? [{
      name: L('أرصدة سالبة', 'Negative balances'),
      rows: [
        [L('الفترة', 'Period'), L('المحفظة', 'Wallet'), L('العملة', 'Currency'), L('الرصيد الختامي', 'Closing balance')].map(text),
        ...report.negativeBalances.map(r => [text(r.period), text(r.wallet.name), text(r.currency), money(r.balance)]),
      ],
    }] : []),
  ];
}

export async function buildWorkbook(input: ExcelInput): Promise<Blob> {
  // Loaded on demand: it is large and only this button needs it.
  const XLSX = await import('xlsx');
  const book = XLSX.utils.book_new();
  for (const { name, rows } of buildSheets(input)) {
    const sheet = XLSX.utils.aoa_to_sheet(rows);
    sheet['!cols'] = rows[0].map((_, i) => ({
      wch: Math.min(45, Math.max(...rows.map((r) => (r[i].z?.startsWith('yyyy') ? r[i].z!.length : String(r[i].v).length))) + 3),
    }));
    sheet['!autofilter'] = { ref: sheet['!ref']! };
    XLSX.utils.book_append_sheet(book, sheet, name);
  }
  book.Workbook = { Views: [{ RTL: input.ar }] };
  const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx', compression: true });
  return new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
