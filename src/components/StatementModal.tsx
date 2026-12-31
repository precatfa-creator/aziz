/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Account statement (كشف حساب): pick a period and wallets, then print them, with
 * the financial summary and its charts in front when asked for — the browser's
 * or Android's "Save as PDF" makes the file. The statements render
 * into #statement-print, which index.css hides on screen and prints alone.
 * Printing from HTML rather than building a PDF in JavaScript is what keeps
 * Arabic shaped and right-to-left.
 */

import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { BarChart3, BrainCircuit, Check, Eye, EyeOff, FileText, Loader2, Printer, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { buildStatements, type Statement } from '../lib/statement';
import { printPage } from '../lib/printPage';
import { buildFinanceReport, countsInReport } from '../lib/financeReport';
import { localDateString } from '../lib/debtTotals';
import { fixed2, withCurrency } from '../lib/money';
import { apiUrl } from '../lib/apiUrl';
import { authHeader } from '../supabase';
import { FinanceReportPages, reviewFacts } from './FinanceReportPages';
import { ImportedHistory, reportHistoryHidden } from './ImportedHistory';
import { PrintHeader } from './PrintHeader';

const keyOf = (s: Statement) => `${s.wallet.id}-${s.currency}-${s.compartment}`;

export const StatementModal: React.FC<{
  onClose: () => void;
  /** Open ready to print this year's summary and AI review, with no statements picked. */
  yearReview?: boolean;
  initialHideHistorical?: boolean;
}> = ({ onClose, yearReview = false, initialHideHistorical }) => {
  const { language, wallets, incomes, expenses, profile, categories, debts, exchangeRate, hideHistoricalData: dashboardHidden } = useApp();
  const [hideHistoricalData, setHideHistoricalData] = useState(() => initialHideHistorical ?? reportHistoryHidden(dashboardHidden));
  const hasImports = incomes.some(i => i.isHistorical) || expenses.some(e => e.isHistorical);
  const ar = language === 'ar';
  // Every statement there is to print — a card with cash has two — each picked
  // on its own. '' covers the wallet's whole history.
  const thisYear = localDateString().slice(0, 4);
  const [year, setYear] = useState(yearReview ? thisYear : '');
  const from = year && `${year}-01-01`;
  const to = year && `${year}-12-31`;
  const years = useMemo(
    () =>
      [...new Set([thisYear, ...[...incomes, ...expenses].map((r) => r.date.slice(0, 4))])]
        .filter((y) => /^(19|20)\d\d$/.test(y))
        .sort()
        .reverse(),
    [incomes, expenses, thisYear],
  );
  const all = useMemo(
    () => wallets.flatMap((w) => buildStatements(w, incomes, expenses, from, to, hideHistoricalData)),
    [wallets, incomes, expenses, from, to, hideHistoricalData],
  );
  const [selected, setSelected] = useState<string[]>(() =>
    yearReview ? [] : all.filter((x) => countsInReport(x.wallet)).map(keyOf),
  );
  const [summary, setSummary] = useState(true);
  const [withAdvice, setWithAdvice] = useState(yearReview);
  // The last review written, kept with the exact figures it was written from.
  const [review, setReview] = useState<{ facts: string; text: string } | null>(null);
  const [masked, setMasked] = useState(false);
  // Opposite of masked, so ticking one clears the other.
  const [detailed, setDetailed] = useState(false);
  // Mounted on the first print and kept until the window closes: Android's print
  // service lays the page out after the call returns, so it must still be there.
  const [printing, setPrinting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const statements = all.filter((x) => selected.includes(keyOf(x)));

  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const period = year || (ar ? 'كل المدة' : 'All time');
  const report = useMemo(
    () =>
      buildFinanceReport({
        wallets, incomes, expenses, categories, from, to,
        rate: exchangeRate, today: localDateString(), skipHistorical: hideHistoricalData,
      }),
    [wallets, incomes, expenses, categories, from, to, exchangeRate, hideHistoricalData],
  );
  const facts = `${language}\n${reviewFacts(report, categories, ar, period, exchangeRate, debts, incomes, expenses, masked)}`;
  const advice = summary && withAdvice && review?.facts === facts ? review.text : undefined;

  const writeAdvice = async () => {
    const res = await fetch(apiUrl('/api/ai/advise'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
      body: JSON.stringify({ language, review: facts }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.advice) throw new Error(data?.error || `HTTP ${res.status}`);
    setReview({ facts, text: data.advice });
  };
  const side = (s: Statement) =>
    s.compartment === 'cash'
      ? s.wallet.isCard === false ? (ar ? 'محفظة نقدية' : 'Cash wallet') : (ar ? 'النقد' : 'Cash')
      : (ar ? 'البطاقة' : 'Card');

  const print = async () => {
    setError('');
    setBusy(true);
    try {
      if (summary && withAdvice && !advice) {
        try {
          await writeAdvice();
        } catch (e) {
          console.error(e);
          setError(ar
            ? 'تعذّرت كتابة نصائح الذكاء الاصطناعي. حاول مرة أخرى، أو أزل خيارها واطبع بدونها.'
            : 'The AI advice could not be written. Try again, or untick it and print without it.');
          return;
        }
      }
      setPrinting(true);
      // Let the statements reach the DOM before the print service reads it.
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      await printPage(`${statements.length ? (ar ? 'كشف حساب' : 'Statement') : (ar ? 'التقرير المالي' : 'Financial report')} ${year || localDateString()}`);
    } catch (e) {
      console.error(e);
      setError(ar ? 'تعذّرت الطباعة على هذا الجهاز.' : 'Printing is not available on this device.');
    } finally {
      setBusy(false);
    }
  };

  const option = (on: boolean, set: (v: boolean) => void, Icon: typeof Eye, title: string, hint: string) => (
    <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className="mt-0.5 w-4 h-4 accent-brand-teal cursor-pointer" />
      <span>
        <span className="flex items-center gap-1.5 text-xs font-bold text-slate-800 dark:text-white">
          <Icon className="w-3.5 h-3.5" />
          {title}
        </span>
        <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{hint}</span>
      </span>
    </label>
  );

  return (
    <div className="fixed inset-0 z-55 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="statement-title">
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        onClick={onClose}
        className="absolute inset-0 bg-slate-950/70 backdrop-blur-md"
      />
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        className="relative w-full max-w-md max-h-[90vh] overflow-y-auto p-6 bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-[2rem] shadow-2xl z-10 space-y-5"
      >
        <button
          onClick={onClose}
          aria-label={ar ? 'إغلاق' : 'Close'}
          className="absolute top-4 end-4 p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 rounded-xl cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex items-center gap-3">
          <span className="w-11 h-11 rounded-2xl flex items-center justify-center bg-brand-teal/10 text-brand-teal border border-brand-teal/20">
            <FileText className="w-5 h-5" />
          </span>
          <div>
            <h3 id="statement-title" className="font-extrabold text-base text-slate-900 dark:text-white">
              {yearReview ? (ar ? 'تقرير السنة' : 'Year report') : (ar ? 'كشف حساب' : 'Account statement')}
            </h3>
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              {ar ? 'اختر الفترة والمحتوى، ثم احفظه PDF من نافذة الطباعة.' : 'Pick the period and contents, then save as PDF from the print dialog.'}
            </p>
          </div>
        </div>

        <label className="block space-y-1.5">
          <span className="text-xs font-bold text-slate-500 dark:text-slate-400">{ar ? 'الفترة' : 'Period'}</span>
          <select
            value={year}
            onChange={(e) => setYear(e.target.value)}
            className="w-full glass-input px-3 py-2.5 text-xs font-bold rounded-xl focus:outline-none focus:ring-1 focus:ring-brand-teal/50 dark:text-white cursor-pointer"
          >
            <option value="">{ar ? 'كل المدة' : 'All time'}</option>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>

        {hasImports && (
          <ImportedHistory ar={ar} location="print" hidden={hideHistoricalData} disabled={busy} onChange={setHideHistoricalData} />
        )}
        {option(summary, setSummary, BarChart3,
          ar ? 'التقرير المالي مع الرسوم' : 'Financial report with charts',
          ar ? 'يشمل التقرير المحافظ المخفية ما لم تستبعدها من الإجمالي. يمكنك اختيار كشوف الحسابات أدناه.' : 'Includes hidden wallets unless excluded from totals. Choose individual statements below.')}
        {summary && option(withAdvice, setWithAdvice, BrainCircuit,
          ar ? 'خلاصة ونصائح بالذكاء الاصطناعي' : 'AI review and advice',
          ar ? 'تُرسل أرقام التقرير إلى Gemini لكتابة صفحة ختامية. يحتاج إنترنت.' : 'Sends the report’s figures to Gemini, which writes a closing page. Needs internet.')}

        {/* One choice per statement: a card's card side and its cash side apart. */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400">{ar ? 'كشوف الحسابات' : 'Account statements'}</span>
            {all.length > 0 && (
              <button
                type="button"
                onClick={() => setSelected(statements.length === all.length ? [] : all.map(keyOf))}
                className="text-[11px] font-bold text-brand-teal cursor-pointer hover:underline"
              >
                {statements.length === all.length ? (ar ? 'إلغاء الكل' : 'Clear all') : (ar ? 'تحديد الكل' : 'Select all')}
              </button>
            )}
          </div>
          {all.length === 0 ? (
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 rounded-xl bg-slate-50 dark:bg-slate-800/50 p-3">
              {ar ? 'لا توجد حركات للطباعة.' : 'Nothing to print yet.'}
            </p>
          ) : (
            <div className="space-y-1.5 max-h-64 overflow-y-auto pe-1">
              {all.map((x) => {
                const k = keyOf(x);
                const on = selected.includes(k);
                return (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggle(k)}
                    className={`w-full flex items-center gap-2 p-2.5 rounded-xl border text-start text-xs font-bold cursor-pointer transition-colors ${
                      on
                        ? 'border-brand-teal bg-brand-teal/5 dark:bg-brand-teal/10 text-slate-800 dark:text-white'
                        : 'border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:border-brand-teal/40'
                    }`}
                  >
                    <span className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 ${on ? 'bg-brand-teal border-brand-teal text-white' : 'border-slate-300 dark:border-slate-700'}`}>
                      {on && <Check className="w-3 h-3 stroke-[3]" />}
                    </span>
                    <span className="min-w-0 break-words">{x.wallet.name}</span>
                    <span className="ms-auto flex items-center gap-1.5 shrink-0">
                      <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
                        {side(x)}
                        {x.currency !== x.wallet.currency && ` · ${x.currency}`}
                      </span>
                      <span className="text-[10px] font-semibold text-slate-400">
                        {x.rows.length} {ar ? 'حركة' : 'rows'}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {option(detailed, (v) => { setDetailed(v); if (v) setMasked(false); }, Eye,
          ar ? 'عرض التفاصيل' : 'Show details',
          ar ? 'التصنيف والملاحظات تحت كل حركة.' : 'Category and notes under each transaction.')}
        {option(masked, (v) => { setMasked(v); if (v) setDetailed(false); }, EyeOff,
          ar ? 'إخفاء التفاصيل' : 'Hide details',
          ar
            ? 'كما يراها المشاهدون: «معاملة 01…» بدل العناوين، و«تحويل» للتحويلات.'
            : 'As viewers see it: “Transaction 01…” instead of titles, “Transfer” for transfers.')}

        {error && (
          <p role="alert" className="text-xs font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 rounded-xl p-2.5">
            {error}
          </p>
        )}

        <button
          type="button"
          disabled={(statements.length === 0 && !summary) || busy}
          onClick={print}
          className="w-full py-3 bg-brand-teal hover:bg-brand-teal/90 disabled:opacity-40 disabled:cursor-not-allowed text-brand-slate font-extrabold text-xs rounded-2xl flex items-center justify-center gap-2 cursor-pointer transition-all"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Printer className="w-4 h-4" />}
          {busy && summary && withAdvice && !advice
            ? (ar ? 'يكتب عزيز الخلاصة…' : 'Writing the review…')
            : (ar ? 'طباعة / حفظ PDF' : 'Print / Save as PDF')}
        </button>
      </motion.div>

      {printing &&
        createPortal(
          <div id="statement-print" dir={ar ? 'rtl' : 'ltr'} className="text-slate-900">
            {summary && (
              <FinanceReportPages
                report={report} ar={ar} period={period} owner={profile?.name} rate={exchangeRate}
                categories={categories} debts={debts} incomes={incomes} expenses={expenses}
                masked={masked} advice={advice}
              />
            )}
            {statements.map((s) => {
              const width = Math.max(2, String(s.rows.filter((r) => !r.isTransfer).length).length);
              const title = (r: Statement['rows'][number]) =>
                !masked
                  ? r.title
                  : r.isTransfer
                    ? (ar ? 'تحويل' : 'Transfer')
                    : `${ar ? 'معاملة' : 'Transaction'} ${String(r.n).padStart(width, '0')}`;
              const fmt = (v: number, sign = '') => withCurrency(`${sign}${fixed2(v)}`, s.currency, ar);
              const cell = 'border-b border-slate-200 px-2 py-1.5 text-[11px]';
              const num = `${cell} text-end tabular-nums whitespace-nowrap`;
              return (
                <section key={`${s.wallet.id}-${s.currency}-${s.compartment}`} className="stmt">
                  <PrintHeader ar={ar} title={ar ? 'كشف حساب' : 'Account statement'} owner={profile?.name}>
                    <p className="text-sm font-extrabold mt-0.5">
                      {s.wallet.name} — {side(s)} — {s.currency}
                    </p>
                    {year && <p className="text-[11px] font-bold text-slate-600 mt-0.5">{ar ? 'الفترة: ' : 'Period: '}{year}</p>}
                    {masked && (
                      <p className="text-[10px] font-bold text-slate-500 mt-0.5">{ar ? '(تفاصيل مخفية)' : '(details hidden)'}</p>
                    )}
                  </PrintHeader>

                  <table className="w-full border-collapse">
                    <thead>
                      <tr className="bg-slate-100 text-[10px] font-black text-slate-700">
                        <th className={`${cell} text-start`}>{ar ? 'التاريخ والوقت' : 'Date & time'}</th>
                        <th className={`${cell} text-start`}>{ar ? 'البيان' : 'Description'}</th>
                        <th className={`${cell} text-start`}>{ar ? 'النوع' : 'Type'}</th>
                        <th className={`${cell} text-end`} dir="ltr">{ar ? 'المبلغ' : 'Amount'}</th>
                        <th className={`${cell} text-end`} dir="ltr">{ar ? 'الرصيد' : 'Balance'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="font-bold bg-slate-50">
                        <td className={`${cell} whitespace-nowrap`}><bdi dir="ltr">{s.openingDate.replace('T', ' ')}</bdi></td>
                        <td className={cell} colSpan={3}>{ar ? 'الرصيد الافتتاحي' : 'Opening balance'}</td>
                        <td className={num} dir="ltr">{fmt(s.opening)}</td>
                      </tr>
                      {s.rows.map((r) => (
                        <tr key={r.id}>
                          <td className={`${cell} whitespace-nowrap`}><bdi dir="ltr">{r.date.replace('T', ' ')}</bdi></td>
                          <td className={cell} dir="auto">
                            {title(r)}
                            {detailed && !masked && (() => {
                              const category = categories.find((c) => c.id === r.categoryId)?.name || r.categoryName;
                              return (category || r.notes) && (
                                <div className="text-[9.5px] text-slate-500 mt-0.5 whitespace-pre-wrap">
                                  {category && <span className="font-bold">{category}</span>}
                                  {category && r.notes && ' — '}
                                  {r.notes}
                                </div>
                              );
                            })()}
                          </td>
                          <td className={`${cell} whitespace-nowrap ${r.credit ? 'text-emerald-700' : 'text-rose-700'}`}>
                            {r.credit ? (ar ? 'إيداع' : 'Earning') : (ar ? 'خصم' : 'Deduction')}
                          </td>
                          <td className={`${num} ${r.credit ? 'text-emerald-700' : 'text-rose-700'}`} dir="ltr">
                            {fmt(r.amount, r.credit ? '+' : '−')}
                          </td>
                          <td className={num} dir="ltr">{fmt(r.balance)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  <div className="mt-4 ms-auto w-64 text-xs space-y-1">
                    <div className="flex justify-between">
                      <span>{ar ? 'إجمالي الإيداعات' : 'Total earnings'}</span>
                      <span className="tabular-nums text-emerald-700" dir="ltr">{fmt(s.totalIn, '+')}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>{ar ? 'إجمالي الخصومات' : 'Total deductions'}</span>
                      <span className="tabular-nums text-rose-700" dir="ltr">{fmt(s.totalOut, '−')}</span>
                    </div>
                    {s.hiddenNet !== 0 && <div className="flex justify-between">
                      <span>{ar ? 'صافي الحركات المخفية' : 'Net hidden movements'}</span>
                      <span dir="ltr">{fmt(s.hiddenNet)}</span>
                    </div>}
                    <div className="flex justify-between border-t-2 border-slate-800 pt-1 font-black text-sm">
                      <span>{ar ? 'الرصيد الختامي' : 'Closing balance'}</span>
                      <span className="tabular-nums" dir="ltr">{fmt(s.closing)}</span>
                    </div>
                  </div>
                </section>
              );
            })}
          </div>,
          document.body,
        )}
    </div>
  );
};
