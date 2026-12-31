/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { useApp } from '../context/AppContext';
import { authHeader } from '../supabase';
import { 
  BarChart3, 
  Printer, 
  BrainCircuit, 
  Calendar, 
  ArrowRightLeft,
  TrendingUp, 
  TrendingDown, 
  FileSpreadsheet, 
  HelpCircle,
  Briefcase,
  AlertCircle,
  Send
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import { buildLedgerContext } from '../lib/aiContext';
import { trimChatHistory, type ChatTurn } from '../lib/chatHistory';
import { apiUrl } from '../lib/apiUrl';
import { buildFinanceReport, isReportSpending, reportRows, isReportIncome, OPENING_CATEGORY, openingLabel } from '../lib/financeReport';
import { buildWorkbook } from '../lib/exportExcel';
import { saveFile } from '../lib/saveFile';
import { localDateString } from '../lib/debtTotals';
import { ImportReview, ImportedHistory, reportHistoryHidden, reportHistoryKey } from './ImportedHistory';
import { StatementModal } from './StatementModal';

export const Reports: React.FC = () => {
  const { 
    t, 
    language, 
    currency: defaultCurrency,
    incomes: allIncomes, 
    expenses: allExpenses, 
    savingsGroups, 
    plannedPurchases, 
    categories,
    wallets,
    exchangeRate,
    hideHistoricalData: dashboardHidden,
  } = useApp();

  const [hideHistoricalData, setHideHistoricalData] = useState(() => reportHistoryHidden(dashboardHidden));
  const hasImports = allIncomes.some(i => i.isHistorical) || allExpenses.some(e => e.isHistorical);
  const { incomes, expenses } = reportRows({
    wallets, incomes: allIncomes, expenses: allExpenses, skipHistorical: hideHistoricalData,
  });

  const [activeGrouping, setActiveGrouping] = useState<'week' | 'month' | 'year'>('month');
  const [activeCurrency, setActiveCurrency] = useState<'LYD' | 'USD'>('LYD');

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState(false);
  const [showYearReport, setShowYearReport] = useState(false);

  // AI Advisor States — one-shot advice and chat replies share a single thread.
  const [aiLoading, setAiLoading] = useState(false);
  const [aiMessages, setAiMessages] = useState<ChatTurn[]>([]);
  const [aiError, setAiError] = useState<string | null>(null);
  const [chatInput, setChatInput] = useState('');

  // Time Utility: Get week number from date
  const getWeekNumber = (dStr: string) => {
    const d = new Date(dStr);
    const dateCopy = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const dayNum = dateCopy.getUTCDay() || 7;
    dateCopy.setUTCDate(dateCopy.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(dateCopy.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil((((dateCopy.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
    return `${dateCopy.getUTCFullYear()}-W${weekNo}`;
  };

  // Aggregated grouped data
  const getAggregatedData = () => {
    const reportList: Record<string, { income: number; expense: number; txs: any[] }> = {};

    const transferInLegs = new Map(
      incomes.filter(inc => inc.transferId).map(inc => [inc.transferId as string, inc]),
    );
    const pairedTransferIds = new Set(
      expenses.filter(exp => exp.transferId).map(exp => exp.transferId as string),
    );
    const transactions = [
      ...incomes
        .filter(inc => !inc.transferId || !pairedTransferIds.has(inc.transferId))
        .map(inc => ({ ...inc, type: 'income' as const })),
      ...expenses.map(exp => ({
        ...exp,
        type: 'expense' as const,
        transferPair: exp.transferId ? transferInLegs.get(exp.transferId) : undefined,
      })),
    ].filter(tx =>
      tx.currency === activeCurrency ||
      ('transferPair' in tx && tx.transferPair?.currency === activeCurrency),
    );

    transactions.forEach(tx => {
      let groupKey = tx.date.substring(0, 4);
      if (activeGrouping === 'month') {
        groupKey = tx.date.substring(0, 7);
      } else if (activeGrouping === 'week') {
        groupKey = getWeekNumber(tx.date);
      }

      if (!reportList[groupKey]) {
        reportList[groupKey] = { income: 0, expense: 0, txs: [] };
      }

      if (tx.type === 'income' && isReportIncome(tx)) reportList[groupKey].income += tx.amount;
      if (tx.type === 'expense' && isReportSpending(tx)) reportList[groupKey].expense += tx.amount;
      reportList[groupKey].txs.push(tx);
    });

    return Object.entries(reportList)
      .sort((x, y) => y[0].localeCompare(x[0])) // sorted DESC by date key
      .map(([key, value]) => ({
        key,
        income: value.income,
        expense: value.expense,
        net: value.income - value.expense,
        txs: value.txs.sort((a,b) => b.date.localeCompare(a.date))
      }));
  };

  const groupedReport = getAggregatedData();

  const exportToExcel = async () => {
    setExporting(true);
    setExportError(false);
    try {
      const report = buildFinanceReport({
        wallets, incomes: allIncomes, expenses: allExpenses, categories,
        from: '', to: '', rate: exchangeRate, today: localDateString(), skipHistorical: hideHistoricalData,
      });
      const blob = await buildWorkbook({ incomes, expenses, wallets, categories, report, ar: language === 'ar' });
      await saveFile(`Aziz-Finance-${localDateString()}.xlsx`, blob);
    } catch (e) {
      console.error(e);
      setExportError(true);
    } finally {
      setExporting(false);
    }
  };

  // Single call path for both the one-shot advice button and the chat box.
  // `messages` present => chat mode server-side; absent => original advice.
  const callAdvisor = async (messages?: ChatTurn[]) => {
    setAiLoading(true);
    setAiError(null);

    const currencyIncomes = incomes.filter(i => i.currency === activeCurrency && isReportIncome(i));
    // The advisor is asked how much is being spent; a withdrawal is not spending
    // and would otherwise read as an extra month of outgoings.
    const currencyExpenses = expenses.filter(e => e.currency === activeCurrency && isReportSpending(e));

    try {
      const response = await fetch(apiUrl('/api/ai/advise'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeader()) },
        body: JSON.stringify({
          // The server only sums these — send amounts, not whole rows, so ids
          // and timestamps never cross the wire. Detail goes via `ledger`.
          incomes: currencyIncomes.map(i => ({ amount: i.amount })),
          expenses: currencyExpenses.map(e => ({ amount: e.amount })),
          jamiyaCount: savingsGroups.filter(g => !g.isArchived).length,
          wishlistCount: plannedPurchases.filter(p => !p.isPurchased).length,
          language,
          defaultCurrency: activeCurrency,
          ...(messages
            ? {
                messages,
                ledger: buildLedgerContext(currencyIncomes, currencyExpenses, categories, language),
              }
            : {}),
        }),
      });

      // The endpoint isn't there at all under plain `vite dev`/`vite preview`,
      // which used to surface as a bare "Unexpected end of JSON input".
      const raw = await response.text();
      let resData: any = null;
      try {
        resData = raw ? JSON.parse(raw) : null;
      } catch {
        throw new Error(
          `${language === 'ar' ? 'رد غير صالح من الخادم' : 'Invalid server response'} (HTTP ${response.status}): ${raw.slice(0, 120) || (language === 'ar' ? 'رد فارغ' : 'empty body')}`,
        );
      }
      if (!response.ok || !resData) {
        throw new Error(
          resData?.error ||
            `${language === 'ar' ? 'رفض الخادم الطلب' : 'Server rejected the request'} (HTTP ${response.status})`,
        );
      }

      setAiMessages(prev => [...(messages ? prev : []), { role: 'model', text: resData.advice }]);
    } catch (err: any) {
      console.error(err);
      setAiError(err.message || 'Failed connecting with AI Advisor.');
    } finally {
      setAiLoading(false);
    }
  };

  const triggerAiAdvisory = () => callAdvisor();

  const sendChat = () => {
    const text = chatInput.trim();
    if (!text || aiLoading) return;
    const next = trimChatHistory(aiMessages, text);
    setAiMessages(prev => [...prev, { role: 'user' as const, text }]);
    setChatInput('');
    callAdvisor(next);
  };

  return (
    <div className="space-y-6 animate-fade-in pb-16">
      
      {showYearReport && <StatementModal yearReview initialHideHistorical={hideHistoricalData} onClose={() => setShowYearReport(false)} />}

      {/* 1. Header, year report & Excel export */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-slate-100 dark:border-slate-800 pb-5">
        <div>
          <h2 className="text-2xl font-black text-slate-900 dark:text-white leading-tight">
            {t.reports}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            {language === 'ar' ? 'تحليلات تفصيلية واستشارة مالية فورية بالذكاء الاصطناعي' : 'Advanced statements and Gemini prompt analysis'}
          </p>
        </div>

        <div className="flex flex-col sm:items-end gap-1.5 self-stretch sm:self-auto">
          <div className="flex gap-2">
            <button
              onClick={() => setShowYearReport(true)}
              className="flex-1 sm:flex-initial px-4 py-2.5 bg-slate-900 hover:bg-slate-800 dark:bg-emerald-500 dark:hover:bg-emerald-600 text-white font-bold text-xs rounded-xl shadow-md flex items-center gap-2 cursor-pointer transition-colors justify-center"
            >
              <Printer className="w-4 h-4" />
              <span>{language === 'ar' ? 'طباعة تقرير السنة' : 'Print year report'}</span>
            </button>
            <button
              onClick={exportToExcel}
              disabled={exporting}
              className="flex-1 sm:flex-initial px-4 py-2.5 bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 disabled:opacity-50 font-bold text-xs rounded-xl flex items-center gap-2 cursor-pointer transition-colors justify-center"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>{t.exportExcel}</span>
            </button>
          </div>
          {exportError && (
            <p role="alert" className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
              {language === 'ar' ? 'تعذّر حفظ ملف Excel. حاول مرة أخرى.' : 'The Excel file could not be saved. Try again.'}
            </p>
          )}
        </div>
      </div>

      {hasImports && (
        <ImportedHistory ar={language === 'ar'} location="reports" hidden={hideHistoricalData}
          disabled={aiLoading || exporting}
          onChange={hidden => {
            setHideHistoricalData(hidden);
            localStorage.setItem(reportHistoryKey, String(hidden));
            setAiMessages([]);
            setAiError(null);
          }} />
      )}

      {!hideHistoricalData && hasImports && <ImportReview incomes={incomes} expenses={expenses} />}

      {/* 2. PREMIUM AI ADVISOR CARD - "Advisor's Corner" */}
      <div className="relative overflow-hidden bg-gradient-to-br from-slate-900 via-slate-950 to-emerald-950 p-6 rounded-3xl border border-emerald-500/20 shadow-xl text-white space-y-4">
        <div className="flex justify-between items-start gap-4">
          <div className="space-y-1">
            <h3 className="font-exrabold text-sm sm:text-base text-emerald-400 flex items-center gap-2">
              <BrainCircuit className="w-5 h-5 animate-pulse" />
              {language === 'ar' ? 'زاوية عزيز الفكرية | مستشارك المالي' : "Aziz's Advisor Corner"}
            </h3>
            <p className="text-xs text-slate-400 max-w-xl">
              {language === 'ar'
                ? 'مستشارك الشخصي الجاهز لتحليل السجل ومصاريفك الحالية، وتقديم توصيات مخصصة للتحوط والادخار بلمسة واحدة.'
                : 'Your dedicated AI accountant. Aziz reads your ledger to generate bespoke recommendations on dynamic circles and savings.'}
            </p>
          </div>

          <button
            onClick={triggerAiAdvisory}
            disabled={aiLoading}
            className="px-4 py-2 bg-emerald-500 hover:bg-emerald-600 text-white font-black text-xs rounded-xl shadow-lg disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
          >
            <BrainCircuit className="w-3.5 h-3.5" />
            <span>{aiLoading ? (language === 'ar' ? 'تحليل...' : 'Drafting...') : (language === 'ar' ? 'استشارة فورية' : 'Ask Advisor')}</span>
          </button>
        </div>

        {/* AI Loading Progress Bar */}
        {aiLoading && (
          <div className="space-y-2.5 py-4" role="status" aria-live="polite">
            {/* Shaped like the answer that is about to replace it. */}
            {['w-11/12', 'w-full', 'w-4/5', 'w-2/3'].map((w) => (
              <div key={w} className={`h-2.5 ${w} rounded-full bg-slate-200/80 dark:bg-slate-800 animate-pulse`} />
            ))}
            <p className="pt-1 text-[11px] text-slate-400">
              {language === 'ar'
                ? 'يقوم عزيز الآن بمطابقة الحسابات وحصيلة النقدية لصياغة توجيه مالي استراتيجي...'
                : 'Aziz is compiling balances and wishlist goals to draft custom financial advice...'}
            </p>
          </div>
        )}

        {/* Conversation: one-shot advice and chat replies share this thread */}
        {aiMessages.length > 0 && (
          <div className="space-y-2 max-h-96 overflow-y-auto">
            {aiMessages.map((m, i) => (
              <div
                key={i}
                className={
                  m.role === 'user'
                    ? 'p-3 bg-emerald-500/15 border border-emerald-500/25 rounded-2xl text-xs sm:text-sm text-emerald-100 ms-auto max-w-[85%] w-fit'
                    : 'p-5 bg-white/5 border border-white/10 rounded-2xl text-xs sm:text-sm text-slate-200 space-y-2'
                }
              >
                {m.role === 'user' ? (
                  <span>{m.text}</span>
                ) : (
                  <div className="markdown-body">
                    <ReactMarkdown>{m.text}</ReactMarkdown>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Ask anything about your own ledger */}
        <div className="flex items-center gap-2">
          <input
            value={chatInput}
            onChange={e => setChatInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') sendChat(); }}
            placeholder={language === 'ar'
              ? 'اسأل عن بياناتك… مثلاً: كم صرفت على الطعام هذا الشهر؟'
              : 'Ask about your data… e.g. how much did I spend on food this month?'}
            className="flex-1 min-w-0 px-4 py-2.5 bg-white/5 border border-white/10 rounded-xl text-xs sm:text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500/50"
          />
          <button
            onClick={sendChat}
            disabled={aiLoading || !chatInput.trim()}
            className="px-4 py-2.5 bg-emerald-500 hover:bg-emerald-600 text-white font-black text-xs rounded-xl shadow-lg disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1.5 flex-shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{language === 'ar' ? 'إرسال' : 'Send'}</span>
          </button>
        </div>

        {/* Error message */}
        {aiError && (
          <div className="p-4 bg-rose-500/10 border border-rose-500/20 rounded-2xl text-xs text-rose-400 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{aiError}</span>
          </div>
        )}

        <div className="absolute right-0 bottom-0 top-0 w-32 bg-gradient-to-l from-emerald-500/5 to-transparent pointer-events-none" />
      </div>

      {/* 3. Aggregation Filters Selector */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-100 dark:border-slate-800 shadow-xs">
        
        {/* Toggle Week/Month/Year */}
        <div className="flex bg-slate-100 dark:bg-slate-950 p-1 rounded-xl">
          {[
            { id: 'week', label: language === 'ar' ? 'أسبوعياً' : 'Weekly' },
            { id: 'month', label: language === 'ar' ? 'شهرياً' : 'Monthly' },
            { id: 'year', label: language === 'ar' ? 'سنوياً' : 'Yearly' }
          ].map(opt => (
            <button
              key={opt.id}
              onClick={() => setActiveGrouping(opt.id as any)}
              className={`px-4 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                activeGrouping === opt.id
                  ? 'bg-white dark:bg-slate-850 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-400 hover:text-slate-650'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Active Currency selector */}
        <div className="flex bg-slate-100 dark:bg-slate-950 p-1 rounded-xl">
          {[
            { id: 'LYD', label: 'د.ل (LYD)' },
            { id: 'USD', label: '$ (USD)' }
          ].map(opt => (
            <button
              key={opt.id}
              onClick={() => setActiveCurrency(opt.id as any)}
              className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                activeCurrency === opt.id
                  ? 'bg-white dark:bg-slate-850 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-400 hover:text-slate-650'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

      </div>

      {/* 4. Grouped Reports Accordions list */}
      <div className="space-y-4">
        {groupedReport.length > 0 ? (
          groupedReport.map((grp) => {
            const isDeficit = grp.net < 0;

            return (
              <div 
                key={grp.key} 
                className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-3xl shadow-xs overflow-hidden"
              >
                {/* Header Summary row */}
                <div className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-50 dark:border-slate-800 bg-slate-50/20 dark:bg-slate-850/10">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-500/80 flex items-center justify-center">
                      <Calendar className="w-5 h-5" />
                    </div>
                    <div>
                      <h4 className="font-extrabold text-sm sm:text-base text-slate-900 dark:text-white leading-tight">
                        {grp.key}
                      </h4>
                      <p className="text-[10px] text-slate-400">
                        {grp.txs.length} {language === 'ar' ? 'عمليات مستقرة' : 'Transactions grouped'}
                      </p>
                    </div>
                  </div>

                  {/* Cashflow totals panel */}
                  <div className="grid grid-cols-3 gap-6 text-center md:text-right">
                    <div className="space-y-0.5">
                      <span className="text-[9px] text-slate-450 block font-bold uppercase">{t.totalIncome}</span>
                      <span className="font-bold text-xs sm:text-sm text-emerald-500">
                        + {grp.income.toLocaleString()}
                      </span>
                    </div>

                    <div className="space-y-0.5">
                      <span className="text-[9px] text-slate-400 block font-bold uppercase">{t.totalExpenses}</span>
                      <span className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white">
                        - {grp.expense.toLocaleString()}
                      </span>
                    </div>

                    <div className="space-y-0.5">
                      <span className="text-[9px] text-slate-400 block font-bold uppercase">{language === 'ar' ? 'الصافي' : 'Net Flow'}</span>
                      <span className={`font-black text-xs sm:text-sm ${isDeficit ? 'text-rose-500' : 'text-emerald-500'}`}>
                        {grp.net.toLocaleString()}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Sub-transactions grouped expanded content list */}
                <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto">
                  {grp.txs.map((tx: any) => {
                    const isInc = tx.type === 'income';
                    const transferPair = tx.transferPair;
                    return (
                      <div key={tx.id} className="p-4 flex justify-between items-center text-xs hover:bg-slate-50/10">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-slate-900 dark:text-white" dir="auto">
                              {tx.title}
                            </span>
                            {transferPair && (
                              <span className="inline-flex items-center gap-1 text-[9px] font-black text-brand-teal bg-brand-teal/5 dark:bg-brand-teal/10 px-1.5 py-0.5 rounded border border-brand-teal/15">
                                <ArrowRightLeft className="w-3 h-3" aria-hidden="true" />
                                {transferPair.currency === tx.currency
                                  ? language === 'ar' ? 'تحويل' : 'Transfer'
                                  : language === 'ar' ? 'صرافة' : 'Exchange'}
                              </span>
                            )}
                            {tx.isInternalImport && <span className="text-[10px] font-bold text-teal-600">{language === 'ar' ? 'تحويل داخلي' : 'Internal transfer'}</span>}
                            {tx.isHistorical && (
                              <span className="text-[9px] font-bold bg-amber-50 dark:bg-amber-950/40 text-amber-600 dark:text-amber-400 px-1.5 py-0.5 rounded border border-amber-200/20 dark:border-amber-900/10">
                                {language === 'ar' ? 'بيانات قديمة/مستوردة' : 'Imported'}
                              </span>
                            )}
                          </div>
                          <span className="text-[10px] text-slate-400 block pb-0.5">
                            {tx.date}
                            {(() => {
                              const parsedCat = categories.find(c => c.id === tx.categoryId);
                              const catLabel = tx.categoryId === OPENING_CATEGORY ? openingLabel(language === 'ar') : tx.categoryName || (parsedCat ? parsedCat.name.split(' / ')[language === 'ar' ? 0 : 1] || parsedCat.name : '');
                              return catLabel ? ` • ${catLabel}` : '';
                            })()}
                          </span>
                        </div>

                        {transferPair ? (
                          <span className="font-black text-brand-teal flex items-center gap-1.5 whitespace-nowrap" style={{ direction: 'ltr' }}>
                            {tx.amount.toLocaleString()} {tx.currency}
                            <ArrowRightLeft className="w-3.5 h-3.5" aria-hidden="true" />
                            {transferPair.amount.toLocaleString()} {transferPair.currency}
                          </span>
                        ) : (
                          <span className={`font-black ${isInc ? 'text-emerald-500' : 'text-slate-800 dark:text-slate-200'}`}>
                            {isInc ? '+' : '-'} {tx.amount.toLocaleString()} {tx.currency === 'LYD' ? t.lydSymbol : t.usdSymbol}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>

              </div>
            );
          })
        ) : (
          <div className="text-center py-16 text-xs text-slate-400 bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-3xl">
            {language === 'ar' ? 'لا تتوفر أي عمليات في عملة البحث النشطة لإعداد تقرير.' : 'No statements matching criteria currently active.'}
          </div>
        )}
      </div>

    </div>
  );
};
