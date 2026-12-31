/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * The financial summary, printed ahead of the account statements: overview,
 * cash flow, spending, wallets and, when asked for, the AI review. Each part
 * starts on its own A4 page (see #statement-print in index.css).
 */

import React from 'react';
import ReactMarkdown from 'react-markdown';
import type { Category, Debt, Expense, Income } from '../types';
import { OPENING_CATEGORY, openingLabel } from '../lib/financeReport';
import type { CategoryTotal, FinanceReport, Totals } from '../lib/financeReport';
import { debtSummary } from '../lib/debtTotals';
import { fixed2, withCurrency } from '../lib/money';
import type { Currency } from '../lib/walletBalance';
import { BalanceChart, FlowChart, INCOME, ShareBar, SPENDING } from './PrintCharts';
import { PrintHeader } from './PrintHeader';

const MAX_CATEGORIES = 14;

export const categoryLabel = (id: string, categories: Category[], ar: boolean) => {
  if (id === OPENING_CATEGORY) return openingLabel(ar);
  const name = categories.find((c) => c.id === id)?.name;
  if (name) return name.split(' / ')[ar ? 0 : 1] || name;
  return id || (ar ? 'بدون تصنيف' : 'Uncategorised');
};

export const bucketLabel = (key: string, ar: boolean, short = false) => {
  if (key.length === 4) return key;
  const [y, m] = key.split('-').map(Number);
  if (short) return `${m}/${String(y).slice(2)}`;
  return new Date(y, m - 1, 1).toLocaleDateString(ar ? 'ar-LY-u-nu-latn' : 'en-US', { month: 'short' });
};

const cell = 'border-b border-slate-200 px-2 py-1.5 text-[11px]';
const num = `${cell} text-end tabular-nums whitespace-nowrap`;
const head = 'bg-slate-100 text-[10px] font-black text-slate-700';

export const FinanceReportPages: React.FC<{
  report: FinanceReport;
  ar: boolean;
  /** "2026", or "All time". */
  period: string;
  owner?: string;
  rate: number;
  categories: Category[];
  debts: Debt[];
  incomes: Income[];
  expenses: Expense[];
  /** Leave transaction titles out, as the hidden-details statements do. */
  masked: boolean;
  advice?: string;
}> = ({ report: r, ar, period, owner, rate, categories, debts, incomes, expenses, masked, advice }) => {
  const m = (v: number, c: Currency = 'LYD') => withCurrency(fixed2(v), c, ar);
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  const usesUsd = r.byCurrency.some((t) => t.currency === 'USD');
  const owed = debtSummary(debts, incomes, expenses);
  const long = r.buckets.length > 12;
  const manyYears = new Set(r.buckets.map((b) => b.key.slice(0, 4))).size > 1;
  const net = r.merged.income - r.merged.spending;
  const hasOutside = r.outsideExpenses.length > 0;
  const active = r.buckets.filter((b) => b.income || b.spending);
  const best = active.length > 1 ? active.reduce((a, b) => (b.net > a.net ? b : a)) : null;
  const worst = active.length > 1 ? active.reduce((a, b) => (b.spending > a.spending ? b : a)) : null;
  const named = (key: string) => (key.length === 4 ? key : `${bucketLabel(key, ar)} ${key.slice(0, 4)}`);

  const header = (title: string) => (
    <PrintHeader
      ar={ar}
      title={title}
      owner={owner}
      meta={usesUsd && <p>{ar ? 'سعر الصرف: ' : 'Rate: '}<bdi dir="ltr">1 $ = {rate} LYD</bdi></p>}
    >
      <p className="text-sm font-extrabold mt-0.5">{period} · {r.includesHistory
        ? (ar ? 'مع المعاملات المستوردة' : 'Including imports')
        : (ar ? 'دون المعاملات المستوردة' : 'Excluding imports')}</p>
      <p className="text-[10px] text-slate-600" dir="ltr" style={{ textAlign: ar ? 'right' : 'left' }}>{r.from} → {r.to}</p>
    </PrintHeader>
  );

  const lines: [string, keyof Totals, '' | '+' | '−'][] = [
    [ar ? 'الرصيد الافتتاحي' : 'Opening balance', 'opening', ''],
    [ar ? 'الدخل' : 'Income', 'income', '+'],
    [ar ? 'المصروف' : 'Spending', 'spending', '−'],
    [ar ? 'منه مدفوع من خارج المحافظ' : 'Of it, paid from outside the wallets', 'outside', '+'],
    [ar ? 'أرصدة بداية غير محسوبة ضمن الدخل' : 'Starting balances excluded from income', 'starting', '+'],
    [ar ? 'تسوية عمليات غير مرتبطة بمحفظة' : 'Adjustment for entries without a wallet', 'unlinked', ''],
    [ar ? 'وارد من الديون' : 'Received through debts', 'debtIn', '+'],
    [ar ? 'صادر للديون' : 'Paid out through debts', 'debtOut', '−'],
    [ar ? 'تحويلات وفروق أخرى' : 'Transfers and other differences', 'other', ''],
  ];
  const shown = lines.filter(([, k]) => !['outside', 'starting', 'unlinked', 'debtIn', 'debtOut', 'other'].includes(k) || r.merged[k] !== 0 || r.byCurrency.some((t) => t[k] !== 0));
  // With one currency the merged column would only repeat it.
  const columns: { label: string; c: Currency; t: Totals }[] = [
    ...r.byCurrency.map((t) => ({ label: t.currency === 'LYD' ? (ar ? 'دينار' : 'LYD') : (ar ? 'دولار' : 'USD'), c: t.currency, t })),
    ...(usesUsd ? [{ label: ar ? 'الإجمالي بالدينار' : 'Total in LYD', c: 'LYD' as Currency, t: r.merged }] : []),
  ];

  const folded = (rows: CategoryTotal[]) => {
    if (rows.length <= MAX_CATEGORIES) return rows.map((c) => ({ ...c, label: categoryLabel(c.id, categories, ar) }));
    const rest = rows.slice(MAX_CATEGORIES - 1);
    return [
      ...rows.slice(0, MAX_CATEGORIES - 1).map((c) => ({ ...c, label: categoryLabel(c.id, categories, ar) })),
      {
        id: '__other',
        label: ar ? `أخرى (${rest.length} تصنيفات)` : `Other (${rest.length} categories)`,
        amount: rest.reduce((s, c) => s + c.amount, 0),
        share: rest.reduce((s, c) => s + c.share, 0),
        count: rest.reduce((s, c) => s + c.count, 0),
      },
    ];
  };

  const categoryTable = (rows: CategoryTotal[], color: string) => (
    <table className="w-full border-collapse">
      <thead>
        <tr className={head}>
          <th className={`${cell} text-start`}>{ar ? 'التصنيف' : 'Category'}</th>
          <th className={`${cell} text-start w-[34%]`}>{ar ? 'الحصة' : 'Share'}</th>
          <th className={`${cell} text-end`} dir="ltr">%</th>
          <th className={`${cell} text-end`} dir="ltr">{ar ? 'العدد' : 'Count'}</th>
          <th className={`${cell} text-end`} dir="ltr">{ar ? 'المبلغ' : 'Amount'}</th>
        </tr>
      </thead>
      <tbody>
        {folded(rows).map((c) => (
          <tr key={c.id}>
            <td className={`${cell} font-bold`}>{c.label}</td>
            <td className={cell}><ShareBar share={c.share} color={color} /></td>
            <td className={num} dir="ltr">{pct(c.share)}</td>
            <td className={num} dir="ltr">{c.count}</td>
            <td className={num} dir="ltr">{m(c.amount)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );

  const h2 = 'text-sm font-black mb-2';
  const none = <p className="text-xs text-slate-600">{ar ? 'لا توجد بيانات في هذه الفترة.' : 'Nothing recorded in this period.'}</p>;

  return (
    <>
      <section className="stmt">
        {header(ar ? 'التقرير المالي' : 'Financial report')}

        <div className="grid grid-cols-2 gap-3 mb-5">
          {[
            [ar ? 'الرصيد الختامي' : 'Closing balance', r.merged.closing],
            [ar ? 'صافي الدخل والمصروف' : 'Net of income and spending', net],
            [ar ? 'إجمالي الدخل' : 'Total income', r.merged.income],
            [ar ? 'إجمالي المصروف' : 'Total spending', r.merged.spending, hasOutside && `${ar ? 'منه من خارج المحافظ:' : 'Of it, outside the wallets:'} ${m(r.merged.outside)}`],
          ].map(([label, value, note]) => (
            <div key={label as string} className="border border-slate-300 rounded-lg p-3">
              <div className="text-[11px] font-bold text-slate-600">{label}</div>
              <div className="text-xl font-black mt-0.5">{m(value as number)}</div>
              {note && <div className="text-[10px] text-slate-600 mt-0.5">{note}</div>}
            </div>
          ))}
        </div>

        <h2 className={h2}>{ar ? 'من الرصيد الافتتاحي إلى الختامي' : 'From opening to closing balance'}</h2>
        <table className="w-full border-collapse mb-5">
          <thead>
            <tr className={head}>
              <th className={`${cell} text-start`}>{ar ? 'البند' : 'Item'}</th>
              {columns.map((c) => <th key={c.label} className={`${cell} text-end`} dir="ltr">{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {shown.map(([label, k, sign]) => (
              <tr key={k}>
                <td className={cell}>{label}</td>
                {columns.map((c) => <td key={c.label} className={num} dir="ltr">{withCurrency(`${c.t[k] ? sign : ''}${fixed2(c.t[k])}`, c.c, ar)}</td>)}
              </tr>
            ))}
            <tr className="font-black bg-slate-50">
              <td className={cell}>{ar ? 'الرصيد الختامي' : 'Closing balance'}</td>
              {columns.map((c) => <td key={c.label} className={num} dir="ltr">{m(c.t.closing, c.c)}</td>)}
            </tr>
          </tbody>
        </table>

        {(best || r.categories[0]) && (
          <>
            <h2 className={h2}>{ar ? 'أبرز الأرقام' : 'Highlights'}</h2>
            <table className="w-full border-collapse mb-5">
              <tbody>
                {best && <tr><td className={cell}>{best.key.length === 4 ? (ar ? 'أفضل سنة (أعلى صافٍ)' : 'Best year (highest net)') : (ar ? 'أفضل شهر (أعلى صافٍ)' : 'Best month (highest net)')}</td><td className={`${cell} font-bold`}>{named(best.key)}</td><td className={num} dir="ltr">{m(best.net)}</td></tr>}
                {worst && worst.spending > 0 && <tr><td className={cell}>{ar ? 'الأعلى صرفاً' : 'Highest spending'}</td><td className={`${cell} font-bold`}>{named(worst.key)}</td><td className={num} dir="ltr">{m(worst.spending)}</td></tr>}
                {r.categories[0] && <tr><td className={cell}>{ar ? 'أكبر تصنيف صرف' : 'Largest spending category'}</td><td className={`${cell} font-bold`}>{categoryLabel(r.categories[0].id, categories, ar)}</td><td className={num} dir="ltr">{m(r.categories[0].amount)}</td></tr>}
                {r.merged.income > 0 && net + r.merged.outside >= 0 && <tr><td className={cell}>{ar ? 'نسبة ما تبقّى من الدخل' : 'Share of income kept'}</td><td className={cell} /><td className={num} dir="ltr">{fixed2(((net + r.merged.outside) / r.merged.income) * 100).replace(/\.?0+$/, '')}%</td></tr>}
              </tbody>
            </table>
          </>
        )}

        {owed.openCount > 0 && (
          <>
            <h2 className={h2}>{ar ? 'الديون المفتوحة اليوم' : 'Open debts today'}</h2>
            <table className="w-full border-collapse">
              <tbody>
                {([[ar ? 'لي عند الآخرين' : 'Owed to me', owed.owedToMe], [ar ? 'عليّ للآخرين' : 'I owe', owed.iOwe]] as const).map(([label, v]) => (
                  <tr key={label}>
                    <td className={cell}>{label}</td>
                    <td className={num} dir="ltr">{m(v.LYD, 'LYD')}</td>
                    <td className={num} dir="ltr">{m(v.USD, 'USD')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {owed.overdueCount > 0 && <p className="text-[11px] font-bold mt-1.5">{ar ? `منها متأخرة: ${owed.overdueCount}` : `Overdue: ${owed.overdueCount}`}</p>}
          </>
        )}

        <p className="text-[9.5px] text-slate-500 mt-4 leading-relaxed">
          {ar ? 'لا تدخل التحويلات والسحوبات النقدية المسجّلة كحركات داخلية والديون في الدخل أو المصروف.' : 'Recorded transfers, cash withdrawals and debts are not counted as income or spending.'}
          {r.merged.unlinked !== 0 && (ar ? ' قد تتضمن القيود المستوردة تحويلات غير مميّزة. راجعها في ملف إكسل.' : ' Imported entries may include unmarked transfers. Review them in Excel.')}
          {hasOutside && (ar ? ' يشمل المصروف ما دُفع من خارج المحافظ (كالذهب)، ولا ينقص ذلك من رصيدها.' : ' Spending includes costs paid from outside the wallets (such as gold); these do not reduce their balance.')}
          {r.excludedWallets > 0 && (ar ? ` لا يشمل التقرير المحافظ المستبعدة من الإجمالي (${r.excludedWallets}).` : ` Wallets explicitly excluded from totals are omitted (${r.excludedWallets}).`)}
          {usesUsd && (ar ? ' حُوّل الدولار إلى الدينار بسعر الصرف الحالي في التطبيق.' : ' Dollars are converted at the app’s current rate.')}
        </p>
      </section>

      <section className="stmt">
        {header(ar ? 'التدفق النقدي' : 'Cash flow')}
        <h2 className={h2}>{ar ? 'الدخل والمصروف (د.ل)' : 'Income and spending (LYD)'}</h2>
        {active.length === 0 ? none : (
          <>
            <div className="flex gap-4 text-[11px] font-bold mb-1">
              {([[INCOME, ar ? 'الدخل' : 'Income'], [SPENDING, ar ? 'المصروف' : 'Spending']] as const).map(([color, label]) => (
                <span key={label} className="flex items-center gap-1.5"><span className="w-3 h-3 rounded-sm" style={{ background: color }} />{label}</span>
              ))}
            </div>
            <FlowChart title={ar ? 'الدخل والمصروف' : 'Income and spending'} data={r.buckets.map((b) => ({ label: bucketLabel(b.key, ar, long || manyYears), income: b.income, spending: b.spending }))} />
          </>
        )}

        {r.buckets.length > 1 && (
          <div className="mt-3">
            <h2 className={h2}>{ar ? 'رصيد كل المحافظ في نهاية كل فترة (د.ل)' : 'Balance of all wallets at the end of each period (LYD)'}</h2>
            <BalanceChart title={ar ? 'الرصيد' : 'Balance'} data={r.buckets.map((b) => ({ label: bucketLabel(b.key, ar, long || manyYears), value: b.closing }))} />
          </div>
        )}

        <table className="w-full border-collapse mt-3">
          <thead>
            <tr className={head}>
              <th className={`${cell} text-start`}>{ar ? 'الفترة' : 'Period'}</th>
              <th className={`${cell} text-end`} dir="ltr">{ar ? 'الدخل' : 'Income'}</th>
              <th className={`${cell} text-end`} dir="ltr">{ar ? 'المصروف' : 'Spending'}</th>
              {hasOutside && <th className={`${cell} text-end`} dir="ltr">{ar ? 'منه من خارج المحافظ' : 'Of it, outside'}</th>}
              <th className={`${cell} text-end`} dir="ltr">{ar ? 'الصافي' : 'Net'}</th>
              <th className={`${cell} text-end`} dir="ltr">{ar ? 'الرصيد' : 'Balance'}</th>
            </tr>
          </thead>
          <tbody>
            {r.buckets.map((b) => (
              <tr key={b.key}>
                <td className={`${cell} font-bold`}>{named(b.key)}</td>
                {[b.income, b.spending, ...(hasOutside ? [b.outside] : []), b.net, b.closing].map((v, i, all) => <td key={i} className={num} dir="ltr">{v || i === all.length - 1 ? m(v) : '—'}</td>)}
              </tr>
            ))}
            <tr className="font-black bg-slate-50">
              <td className={cell}>{ar ? 'المجموع' : 'Total'}</td>
              {[r.merged.income, r.merged.spending, ...(hasOutside ? [r.merged.outside] : []), net, r.merged.closing].map((v, i) => <td key={i} className={num} dir="ltr">{m(v)}</td>)}
            </tr>
          </tbody>
        </table>
      </section>

      <section className="stmt">
        {header(ar ? 'أين ذهب المال ومن أين جاء' : 'Where money went and came from')}
        <h2 className={h2}>{ar ? 'المصروف حسب التصنيف' : 'Spending by category'}</h2>
        {r.categories.length ? categoryTable(r.categories, SPENDING) : none}
        <h2 className={`${h2} mt-5`}>{ar ? 'الدخل حسب التصنيف' : 'Income by category'}</h2>
        {r.incomeCategories.length ? categoryTable(r.incomeCategories, INCOME) : none}
      </section>

      {(hasOutside || (!masked && r.topExpenses.length > 0) || r.negativeBalances.length > 0) && (
        <section className="stmt">
          {header(ar ? 'تفاصيل المصروف ومراجعة الأرصدة' : 'Spending details and balance review')}
          {hasOutside && (
            <div>
              <h2 className={h2}>{ar ? 'مصاريف مدفوعة من خارج المحافظ' : 'Costs paid from outside the wallets'}</h2>
              <table className="w-full border-collapse">
                <thead>
                  <tr className={head}>
                    <th className={`${cell} text-start`}>{ar ? 'التاريخ' : 'Date'}</th>
                    <th className={`${cell} text-start`}>{ar ? 'المصدر' : 'Paid from'}</th>
                    <th className={`${cell} text-start`}>{masked ? (ar ? 'التصنيف' : 'Category') : (ar ? 'البيان' : 'Description')}</th>
                    <th className={`${cell} text-end`} dir="ltr">{ar ? 'المبلغ' : 'Amount'}</th>
                  </tr>
                </thead>
                <tbody>
                  {r.outsideExpenses.map((e) => (
                    <tr key={e.id}>
                      <td className={`${cell} whitespace-nowrap`}><bdi dir="ltr">{e.date.slice(0, 10)}</bdi></td>
                      <td className={`${cell} font-bold`}><bdi>{e.externalSource}</bdi></td>
                      <td className={cell}><bdi>{masked ? categoryLabel(e.categoryId, categories, ar) : e.title}</bdi></td>
                      <td className={num} dir="ltr">{m(e.amount, e.currency)}</td>
                    </tr>
                  ))}
                  {r.outsideExpenses.length > 1 && (
                    <tr className="font-black bg-slate-50">
                      <td className={cell} colSpan={3}>{ar ? 'المجموع' : 'Total'}{usesUsd && (ar ? ' (بالدينار)' : ' (in LYD)')}</td>
                      <td className={num} dir="ltr">{m(r.merged.outside)}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
          {!masked && r.topExpenses.length > 0 && (
            <div className="mt-5 break-inside-avoid">
              <h2 className={h2}>{ar ? 'أكبر المصاريف' : 'Largest expenses'}</h2>
              <table className="w-full border-collapse">
                <tbody>
                  {r.topExpenses.map((e) => (
                    <tr key={e.id}>
                      <td className={`${cell} whitespace-nowrap`} dir="ltr" style={{ textAlign: ar ? 'right' : 'left' }}>{e.date.slice(0, 10)}</td>
                      <td className={cell}><bdi>{e.title}</bdi>{e.externalSource && <span className="text-slate-600"> — {ar ? 'خارجي: ' : 'Outside: '}<bdi>{e.externalSource}</bdi></span>}</td>
                      <td className={num} dir="ltr">{m(e.amount, e.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {r.negativeBalances.length > 0 && (
            <div className="mt-5 break-inside-avoid [&_td]:py-1 [&_th]:py-1">
              <h2 className={h2}>{ar ? 'أرصدة سالبة في نهاية الفترة' : 'Negative balances at period end'}</h2>
              <table className="w-full border-collapse">
                <thead>
                  <tr className={head}>
                    <th className={`${cell} text-start`}>{ar ? 'الفترة' : 'Period'}</th>
                    <th className={`${cell} text-start`}>{ar ? 'المحفظة' : 'Wallet'}</th>
                    <th className={`${cell} text-end`}>{ar ? 'الرصيد' : 'Balance'}</th>
                  </tr>
                </thead>
                <tbody>
                  {r.negativeBalances.map(x => (
                    <tr key={`${x.period}-${x.wallet.id}-${x.currency}`}>
                      <td className={cell}><bdi dir="ltr">{x.period}</bdi></td>
                      <td className={cell}><bdi>{x.wallet.name}</bdi></td>
                      <td className={num} dir="ltr">{m(x.balance, x.currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <section className="stmt">
        {header(ar ? 'حالة المحافظ' : 'Wallet status')}
        {r.wallets.length === 0 ? none : (
          <table className="w-full border-collapse">
            <thead>
              <tr className={head}>
                <th className={`${cell} text-start`}>{ar ? 'المحفظة' : 'Wallet'}</th>
                <th className={`${cell} text-end`} dir="ltr">{ar ? 'الافتتاحي' : 'Opening'}</th>
                <th className={`${cell} text-end`} dir="ltr">{ar ? 'دخل إليها' : 'Money in'}</th>
                <th className={`${cell} text-end`} dir="ltr">{ar ? 'خرج منها' : 'Money out'}</th>
                <th className={`${cell} text-end`} dir="ltr">{ar ? 'الختامي' : 'Closing'}</th>
                <th className={`${cell} text-start w-[20%]`}>{ar ? 'حصتها من المال' : 'Share of money'}</th>
              </tr>
            </thead>
            <tbody>
              {r.wallets.map((x) => (
                <tr key={`${x.wallet.id}-${x.currency}`}>
                  <td className={`${cell} font-bold`} dir="auto">{x.wallet.name}</td>
                  <td className={num} dir="ltr">{m(x.opening, x.currency)}</td>
                  <td className={num} dir="ltr">{m(x.moneyIn, x.currency)}</td>
                  <td className={num} dir="ltr">{m(x.moneyOut, x.currency)}</td>
                  <td className={`${num} font-black`} dir="ltr">{m(x.closing, x.currency)}</td>
                  <td className={cell}>
                    <div className="flex items-center gap-1.5">
                      <ShareBar share={x.share} />
                      <span className="text-[10px] tabular-nums w-10 shrink-0 text-end" dir="ltr">{pct(x.share)}</span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="text-[9.5px] text-slate-500 mt-3">
          {ar ? 'تشمل حركة المحفظة التحويلات والديون. المحافظ مرتبة من الأقدم إلى الأحدث.' : 'Wallet movements include transfers and debts. Wallets are listed oldest first.'}
        </p>
      </section>

      {advice && (
        <section className="stmt">
          {header(ar ? 'خلاصة الفترة ونصائح عزيز' : 'Period review and advice')}
          <div className="print-markdown" dir="auto"><ReactMarkdown>{advice}</ReactMarkdown></div>
          <p className="text-[9.5px] text-slate-500 mt-4 border-t border-slate-200 pt-2">
            {ar ? 'كتب الذكاء الاصطناعي هذه الصفحة اعتماداً على أرقام هذا التقرير، وقد يخطئ. راجعها قبل اتخاذ قرار مالي.' : 'AI wrote this page from the figures in this report, and it can be wrong. Check it before making a financial decision.'}
          </p>
        </section>
      )}
    </>
  );
};

/** The report as plain text for the AI: totals and labels only, no ids or notes. */
export function reviewFacts(r: FinanceReport, categories: Category[], ar: boolean, period: string, rate: number, debts: Debt[], incomes: Income[], expenses: Expense[], masked: boolean): string {
  const n = (v: number) => String(Math.round(v * 100) / 100);
  const owed = debtSummary(debts, incomes, expenses);
  const t = r.merged;
  return [
    `Period: ${period} (${r.from} to ${r.to}). Imported transactions ${r.includesHistory ? 'included' : 'excluded'}. All amounts in LYD unless marked. 1 USD = ${rate} LYD.`,
    `Opening balance ${n(t.opening)}; income ${n(t.income)}; spending ${n(t.spending)}${t.outside ? `, of which ${n(t.outside)} was paid from outside the wallets (${[...new Set(r.outsideExpenses.map((e) => e.externalSource!.slice(0, 40)))].slice(0, 5).join(', ')}) and did not reduce their balance` : ''}; net ${n(t.income - t.spending)}; starting balances excluded from income ${n(t.starting)}; correction for imported entries that belong to no wallet ${n(t.unlinked)}; debt money in (borrowed by me, or collected from people who owed me) ${n(t.debtIn)}; debt money out (lent by me, or repaid to people I owed) ${n(t.debtOut)}; transfers and other differences ${n(t.other)}; closing balance ${n(t.closing)}.`,
    `Open debts today: owed to me ${n(owed.owedToMe.LYD)} LYD and ${n(owed.owedToMe.USD)} USD; I owe ${n(owed.iOwe.LYD)} LYD and ${n(owed.iOwe.USD)} USD; overdue debts: ${owed.overdueCount}.`,
    'By period (income / spending / closing balance):',
    ...r.buckets.map((b) => `- ${b.key}: ${n(b.income)} / ${n(b.spending)} / ${n(b.closing)}`),
    'Spending by category:',
    ...r.categories.slice(0, 15).map((c) => `- ${categoryLabel(c.id, categories, ar).slice(0, 60)}: ${n(c.amount)} (${(c.share * 100).toFixed(1)}%, ${c.count} transactions)`),
    'Income by category:',
    ...r.incomeCategories.slice(0, 10).map((c) => `- ${categoryLabel(c.id, categories, ar).slice(0, 60)}: ${n(c.amount)} (${(c.share * 100).toFixed(1)}%)`),
    // Hidden details are hidden from the AI too: its page is printed.
    ...(masked ? [] : ['Largest expenses:']),
    ...(masked ? [] : r.topExpenses).map((e) => `- ${e.date.slice(0, 10)} ${e.title.slice(0, 60)}: ${n(e.amount)} ${e.currency}`),
  ].join('\n');
}
