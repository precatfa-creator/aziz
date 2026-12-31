import React from 'react';
import { useApp } from "../context/AppContext";
import type { Income, Expense } from "../types";
import { fixed2 } from "../lib/money";
import { movementLabel } from "../lib/financeReport";

// Report preferences are local to this device, independent of the dashboard.
export const reportHistoryKey = 'aziz_report_hide_historical';
export function reportHistoryHidden(fallback: boolean) {
  const value = localStorage.getItem(reportHistoryKey);
  return value === null ? fallback : value === 'true';
}

export function ImportedHistory({ ar, hidden, onChange, location, disabled = false }: {
  ar: boolean;
  hidden: boolean;
  onChange: (hidden: boolean) => void;
  location: 'dashboard' | 'reports' | 'print';
  disabled?: boolean;
}) {
  const hint = {
    dashboard: ar ? 'يُطبّق على الرئيسية والسجل المالي. أرصدة المحافظ لا تتغير.' : 'Applies to the dashboard and transaction history. Wallet balances stay the same.',
    reports: ar ? 'يُطبّق على التقارير وإكسل والمستشار، دون تغيير الرئيسية.' : 'Applies to reports, Excel and the advisor. Your dashboard setting stays unchanged.',
    print: ar ? 'لهذه النسخة فقط، بما في ذلك ملخص السنة والنصائح.' : 'For this printout only, including the year summary and advice.',
  };
  const title = location === 'dashboard'
    ? (ar ? 'إظهار المعاملات المستوردة' : 'Show imported transactions')
    : (ar ? 'تضمين المعاملات المستوردة' : 'Include imported transactions');
  return (
    <label className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900 cursor-pointer">
      <input type="checkbox" aria-label={title} checked={!hidden} disabled={disabled}
        onChange={e => onChange(!e.target.checked)} className="h-4 w-4 shrink-0 cursor-pointer accent-emerald-600" />
      <span>
        <span className="block text-xs font-bold text-slate-800 dark:text-white">{title}</span>
        <span className="block mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{hint[location]}</span>
      </span>
    </label>
  );
}

type ImportedRow = (Income | Expense) & { type: 'income' | 'expense' };

function canMark(row: ImportedRow) {
  const e = row as Expense;
  return row.isHistorical && !row.transferId && !row.debtRole && !(row as Income).isOpening &&
    !e.externalSource && !e.splitId && !e.isRefunded && e.expenseKind !== 'cash_withdrawal';
}

export function ImportAction({ row }: { row: ImportedRow }) {
  const { language, setInternalImport } = useApp();
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  if (!canMark(row)) return null;
  const ar = language === 'ar';
  const marked = !!row.isInternalImport;
  async function toggle() {
    setBusy(true);
    setFailed(false);
    try {
      await setInternalImport(row.type, row.id, !marked);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <button type="button" disabled={busy} onClick={toggle} aria-pressed={marked}
        className="rounded-lg border border-teal-600/30 px-2 py-2 text-[11px] font-bold text-teal-700 dark:text-teal-300 hover:bg-teal-500/10 cursor-pointer disabled:opacity-60">
        {busy ? '…' : marked
          ? (ar ? 'تحويل داخلي · تراجع' : 'Internal transfer · Undo')
          : (ar ? 'اعتبارها تحويلاً داخلياً' : 'Mark as internal transfer')}
      </button>
      {failed && <span role="alert" className="text-xs text-rose-600">{ar ? 'تعذر الحفظ. حاول مجدداً.' : 'Could not save. Try again.'}</span>}
    </span>
  );
}

export function ImportReview({ incomes, expenses }: { incomes: Income[]; expenses: Expense[] }) {
  const { language, categories } = useApp();
  const ar = language === 'ar';
  const [filter, setFilter] = React.useState('suggested');
  const rows = [
    ...expenses.map(row => ({ ...row, type: 'expense' as const })),
    ...incomes.map(row => ({ ...row, type: 'income' as const })),
  ].filter(canMark).sort((a,b) => b.date.localeCompare(a.date));
  if (!rows.length) return null;
  const label = (r: ImportedRow) => r.categoryName || categories.find(c => c.id === r.categoryId)?.name || '';
  const visible = rows.filter(r => filter === 'all' || (filter === 'marked' ? r.isInternalImport
    : (r.isInternalImport || movementLabel(label(r)))));
  return (
    <details className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900 text-xs dark:text-white">
      <summary className="font-bold cursor-pointer">{ar ? 'مراجعة المعاملات المستوردة' : 'Review imported transactions'} ({rows.length})</summary>
      <p className="my-3 leading-relaxed text-slate-600 dark:text-slate-300">
        {ar ? 'التحويل الداخلي يبقى في السجل ولا يُحسب ضمن الدخل أو المصروف. إذا استوردت طرفَي التحويل، حدّد كل طرف على حدة.' :
          'Internal transfers stay in history and are excluded from income and spending. If both sides were imported, mark each one separately.'}
      </p>
      <select className="glass-input p-2 rounded-lg dark:bg-slate-900" value={filter} onChange={e => setFilter(e.target.value)}
        aria-label={ar ? 'تصفية المستورد' : 'Filter imports'}>
        <option value="suggested">{ar ? 'تحويلات محتملة ومحددة' : 'Possible and marked transfers'}</option>
        <option value="marked">{ar ? 'التحويلات المحددة' : 'Marked transfers'}</option>
        <option value="all">{ar ? 'كل المعاملات المستوردة' : 'All imported transactions'}</option>
      </select>
      <div className="mt-2 max-h-80 overflow-auto divide-y divide-slate-100 dark:divide-slate-800">
        {visible.length === 0 && <p className="p-3">{ar ? 'لا توجد نتائج' : 'No matches'}</p>}
        {visible.map(row => (
          <div key={row.type + row.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <div className="min-w-0 break-words">
              <bdi className="font-bold">{row.title}</bdi> · <bdi dir="ltr">{row.type === 'income' ? '+' : '−'}{fixed2(row.amount)} {row.currency}</bdi>
              <div className="mt-1 text-slate-500 dark:text-slate-400"><bdi>{row.date.slice(0, 10)}</bdi> · {label(row)}</div>
            </div>
            <ImportAction row={row} />
          </div>
        ))}
      </div>
    </details>
  );
}
