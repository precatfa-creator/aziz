/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Debts as their own screen. A debt is an obligation, not a due flag on an
 * expense: it has a direction, a person, a currency and a due date, and every
 * real movement of money stays in the ledger linked to it. This screen only
 * writes through the context, so the balance rules live in one place.
 */

import React, { useMemo, useState } from "react";
import { useApp } from "../context/AppContext";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  Check,
  HandCoins,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Wallet as WalletIcon,
  X,
} from "lucide-react";
import { ConfirmModal } from "./ConfirmModal";
import type { Debt } from "../types";
import {
  debtRepaymentCount,
  debtSummary,
  debtTotals,
  isDebtOverdue,
  localDateString,
} from "../lib/debtTotals";

type Direction = "owed_to_me" | "i_owe";
type Filter = "open" | "settled" | "written_off" | "all";

const emptyForm = {
  direction: "owed_to_me" as Direction,
  person: "",
  amount: "",
  currency: "LYD" as "LYD" | "USD",
  walletId: "",
  date: localDateString(),
  dueDate: "",
  notes: "",
};

export const DebtManager: React.FC = () => {
  const {
    t,
    language,
    wallets,
    debts,
    incomes,
    expenses,
    addDebt,
    updateDebt,
    deleteDebt,
    repayDebt,
    writeOffDebt,
  } = useApp();

  const ar = language === "ar";
  const [filter, setFilter] = useState<Filter>("open");
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Debt | null>(null);
  const [form, setForm] = useState({ ...emptyForm });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  const [repaying, setRepaying] = useState<Debt | null>(null);
  const [repayAmount, setRepayAmount] = useState("");
  const [repayWalletId, setRepayWalletId] = useState("");
  const [repayDate, setRepayDate] = useState(localDateString());
  const [repayNotes, setRepayNotes] = useState("");
  const [repayError, setRepayError] = useState("");

  const [confirm, setConfirm] = useState<{
    open: boolean;
    title: string;
    message: string;
    type?: "danger" | "warning" | "info";
    onConfirm: () => void;
  }>({ open: false, title: "", message: "", onConfirm: () => {} });

  const summary = useMemo(
    () => debtSummary(debts, incomes, expenses),
    [debts, incomes, expenses],
  );

  const today = localDateString();
  const money = (value: number, currency: "LYD" | "USD") =>
    new Intl.NumberFormat(ar ? "ar-u-nu-latn" : "en-US", {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }).format(value);

  const walletOptions = wallets.filter((w) => w.currency === form.currency);
  const repayWalletOptions = wallets.filter(
    (w) => w.currency === repaying?.currency,
  );

  const defaultWallet = (currency: "LYD" | "USD", preferredId?: string) => {
    const preferred = wallets.find(
      (w) => w.id === preferredId && w.currency === currency,
    );
    if (preferred) return preferred;
    return (
      wallets.find((w) => w.currency === currency && !w.isHidden) ||
      wallets.find((w) => w.currency === currency)
    );
  };

  const openAdd = () => {
    const wallet =
      defaultWallet(form.currency) ||
      wallets.find((w) => !w.isHidden) ||
      wallets[0];
    setEditing(null);
    setForm({
      ...emptyForm,
      currency: wallet?.currency || form.currency,
      walletId: wallet?.id || "",
      date: localDateString(),
    });
    setFormError("");
    setShowForm(true);
  };

  const openEdit = (debt: Debt) => {
    const principal =
      incomes.find((i) => i.debtId === debt.id && i.debtRole === "principal") ||
      expenses.find((e) => e.debtId === debt.id && e.debtRole === "principal");
    setEditing(debt);
    setForm({
      direction: debt.direction,
      person: debt.person,
      amount: String(debt.amount),
      currency: debt.currency,
      walletId: principal?.walletId || defaultWallet(debt.currency)?.id || "",
      date: principal?.date || localDateString(),
      dueDate: debt.dueDate || "",
      notes: debt.notes || "",
    });
    setFormError("");
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");
    const amount = Number(form.amount);
    if (!form.person.trim()) {
      setFormError(ar ? "اكتب اسم الشخص." : "Enter the person's name.");
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      setFormError(ar ? "أدخل مبلغاً صحيحاً." : "Enter a valid amount.");
      return;
    }
    if (!form.walletId) {
      setFormError(ar ? "اختر محفظة." : "Choose a wallet.");
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        await updateDebt(editing.id, {
          person: form.person,
          amount,
          dueDate: form.dueDate || null,
          notes: form.notes || null,
          walletId: form.walletId,
        });
      } else {
        await addDebt({
          direction: form.direction,
          person: form.person,
          amount,
          currency: form.currency,
          dueDate: form.dueDate || undefined,
          notes: form.notes || undefined,
          walletId: form.walletId,
          date: form.date,
        });
      }
      setShowForm(false);
      setEditing(null);
    } catch (err) {
      console.error(err);
      setFormError(
        ar
          ? "تعذّر حفظ الدين. تحقق من الاتصال والمحفظة."
          : "Could not save the debt. Check the connection and wallet.",
      );
    } finally {
      setSaving(false);
    }
  };

  const openRepay = (debt: Debt) => {
    const { remaining } = debtTotals(debt, incomes, expenses);
    const wallet = defaultWallet(debt.currency);
    setRepaying(debt);
    setRepayAmount(remaining > 0 ? String(remaining) : "");
    setRepayWalletId(wallet?.id || "");
    setRepayDate(localDateString());
    setRepayNotes("");
    setRepayError("");
  };

  const handleRepay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repaying) return;
    const amount = Number(repayAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setRepayError(ar ? "أدخل مبلغاً صحيحاً." : "Enter a valid amount.");
      return;
    }
    if (amount > debtTotals(repaying, incomes, expenses).remaining) {
      setRepayError(ar ? "المبلغ أكبر من المتبقي." : "Amount exceeds the remaining debt.");
      return;
    }
    if (!repayWalletId) {
      setRepayError(ar ? "اختر محفظة." : "Choose a wallet.");
      return;
    }
    setSaving(true);
    try {
      await repayDebt(
        repaying.id,
        amount,
        repayWalletId,
        repayDate,
        repayNotes || undefined,
      );
      setRepaying(null);
    } catch (err) {
      console.error(err);
      setRepayError(
        ar ? "تعذّر تسجيل السداد." : "Could not record the repayment.",
      );
    } finally {
      setSaving(false);
    }
  };

  const visible = useMemo(() => {
    const list = debts.filter((d) => filter === "all" || d.status === filter);
    return list.sort((a, b) => {
      // Overdue first, then nearest due date, then newest.
      const overdueA = isDebtOverdue(a, today) ? 0 : 1;
      const overdueB = isDebtOverdue(b, today) ? 0 : 1;
      if (overdueA !== overdueB) return overdueA - overdueB;
      if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      if (a.dueDate) return -1;
      if (b.dueDate) return 1;
      return b.createdAt.getTime() - a.createdAt.getTime();
    });
  }, [debts, filter, today]);

  const statusLabel = (status: Debt["status"]) =>
    status === "open"
      ? ar
        ? "مفتوح"
        : "Open"
      : status === "settled"
        ? ar
          ? "مسدد"
          : "Settled"
        : ar
          ? "ملغى"
          : "Written off";

  const directionLabel = (direction: Direction) =>
    direction === "owed_to_me"
      ? ar
        ? "مستحق لي"
        : "Owed to me"
      : ar
        ? "عليّ"
        : "I owe";

  return (
    <div className="space-y-6 animate-fade-in pb-16">
      {/* Header */}
      <div className="glass-card rounded-3xl p-6 sm:p-8 flex flex-col md:flex-row justify-between items-start md:items-center gap-5">
        <div>
          <h2 className="text-3xl font-black text-brand-slate dark:text-white leading-tight flex items-center gap-3">
            <span className="p-2.5 rounded-2xl bg-brand-slate text-white shadow-xl shadow-brand-slate/10 dark:bg-white dark:text-brand-slate">
              <HandCoins className="w-6 h-6" />
            </span>
            <span>{ar ? "الديون" : "Debts"}</span>
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-2 max-w-xl font-medium">
            {ar
              ? "سجّل ما لك وما عليك. الإقراض والسداد حركات حقيقية في الدفتر، والمتبقي يُحسب من السداد فقط."
              : "Track what you owe and what others owe you. Each payment updates your wallet and the remaining debt."}
          </p>
        </div>
        <button
          type="button"
          onClick={openAdd}
          className="w-full md:w-auto px-5 py-3 bg-brand-teal hover:bg-brand-teal/90 text-brand-slate font-extrabold text-xs rounded-2xl shadow-lg flex items-center justify-center gap-2 cursor-pointer transition-all duration-300 hover:scale-[1.02]"
        >
          <Plus className="w-4 h-4 stroke-[3]" />
          {ar ? "إضافة دين" : "Add debt"}
        </button>
      </div>

      {/* Summary */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {(
          [
            {
              direction: "owed_to_me" as Direction,
              values: summary.owedToMe,
              tone: "emerald",
              icon: ArrowDownLeft,
            },
            {
              direction: "i_owe" as Direction,
              values: summary.iOwe,
              tone: "rose",
              icon: ArrowUpRight,
            },
          ] as const
        ).map((card) => {
          const Icon = card.icon;
          const overdue = debts.filter(d => d.direction === card.direction && isDebtOverdue(d, today)).length;
          return (
            <div
              key={card.direction}
              className="glass-card rounded-3xl p-5 relative overflow-hidden"
            >
              <div className="flex items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`w-10 h-10 rounded-2xl flex items-center justify-center ${
                      card.tone === "emerald"
                        ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                        : "bg-rose-500/10 text-rose-600 dark:text-rose-400"
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                  </span>
                  <span className="text-xs font-black text-slate-700 dark:text-slate-200">
                    {directionLabel(card.direction)}
                  </span>
                </div>
                {overdue > 0 && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-black text-rose-600 dark:text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-lg px-2 py-1">
                    <AlertTriangle className="w-3 h-3" />
                    {overdue} {ar ? "متأخر" : "overdue"}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                {(["LYD", "USD"] as const).map((currency) => (
                  <div
                    key={currency}
                    className="rounded-2xl bg-slate-50/70 dark:bg-slate-900/40 border border-slate-100 dark:border-slate-800/60 p-3"
                  >
                    <span className="block text-[9px] font-black uppercase tracking-wider text-slate-400">
                      {currency}
                    </span>
                    <span
                      className={`block mt-1 text-lg font-black font-mono tabular-nums ${
                        card.tone === "emerald"
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-rose-600 dark:text-rose-400"
                      }`}
                    >
                      {money(card.values[currency], currency)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* Filters */}
      <div className="flex items-center gap-2 overflow-x-auto scrollbar-hide">
        {(
          [
            { id: "open", label: ar ? "المفتوحة" : "Open" },
            { id: "settled", label: ar ? "المسددة" : "Settled" },
            { id: "written_off", label: ar ? "الملغاة" : "Written off" },
            { id: "all", label: ar ? "الكل" : "All" },
          ] as { id: Filter; label: string }[]
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setFilter(item.id)}
            className={`px-3.5 py-2 rounded-xl text-[11px] font-black shrink-0 transition-all cursor-pointer border ${
              filter === item.id
                ? "bg-brand-slate border-brand-slate text-white dark:bg-white dark:text-brand-slate dark:border-white"
                : "bg-white dark:bg-slate-900 border-slate-100 dark:border-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-850"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Debt list */}
      {visible.length === 0 ? (
        <div className="glass-card rounded-3xl p-10 text-center space-y-3">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-100 dark:bg-slate-900 text-slate-400 flex items-center justify-center">
            <HandCoins className="w-7 h-7" />
          </div>
          <p className="text-sm font-black text-slate-800 dark:text-slate-200">
            {filter === "open"
              ? ar
                ? "لا توجد ديون مفتوحة."
                : "No open debts."
              : ar
                ? "لا توجد ديون في هذا التصنيف."
                : "No debts in this filter."}
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
            {ar
              ? "أضف ديناً ليظهر هنا، ويمكنك تسجيل السداد في أي وقت."
              : "Add a debt to see it here, then record repayments at any time."}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {visible.map((debt) => {
            const totals = debtTotals(debt, incomes, expenses);
            const repayments = debtRepaymentCount(debt, incomes, expenses);
            const overdue = isDebtOverdue(debt, today);
            const owedToMe = debt.direction === "owed_to_me";
            return (
              <div
                key={debt.id}
                className={`glass-card rounded-3xl p-5 border ${
                  overdue
                    ? "border-rose-300/60 dark:border-rose-900/60"
                    : "border-transparent"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm font-black text-slate-900 dark:text-white truncate">
                        {debt.person}
                      </h3>
                      <span
                        className={`text-[9px] font-black px-2 py-0.5 rounded-lg border ${
                          debt.status === "open"
                            ? "bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20"
                            : debt.status === "settled"
                              ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20"
                              : "bg-slate-500/10 text-slate-500 dark:text-slate-400 border-slate-500/20"
                        }`}
                      >
                        {statusLabel(debt.status)}
                      </span>
                      {overdue && (
                        <span className="inline-flex items-center gap-1 text-[9px] font-black text-rose-600 dark:text-rose-400">
                          <AlertTriangle className="w-3 h-3" />
                          {ar ? "متأخر" : "Overdue"}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-[10px] font-bold text-slate-500 dark:text-slate-400 flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`inline-flex items-center gap-1 ${
                          owedToMe
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-rose-600 dark:text-rose-400"
                        }`}
                      >
                        {owedToMe ? (
                          <ArrowDownLeft className="w-3 h-3" />
                        ) : (
                          <ArrowUpRight className="w-3 h-3" />
                        )}
                        {directionLabel(debt.direction)}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span>{debt.currency}</span>
                      {debt.dueDate && (
                        <>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="w-3 h-3" />
                            {debt.dueDate}
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                  <div className="text-end shrink-0">
                    <span className="block text-[9px] font-bold text-slate-400">
                      {ar ? "المتبقي" : "Remaining"}
                    </span>
                    <span className="block text-lg font-black font-mono tabular-nums text-slate-900 dark:text-white">
                      {money(totals.remaining, debt.currency)}
                    </span>
                    <span className="block text-[9px] font-bold text-slate-400">
                      {ar ? "من" : "of"} {money(totals.principal, debt.currency)}
                    </span>
                  </div>
                </div>

                {/* Progress */}
                <div className="mt-4">
                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        owedToMe ? "bg-emerald-500" : "bg-rose-500"
                      }`}
                      style={{
                        width: `${Math.min(100, totals.principal > 0 ? (totals.repaid / totals.principal) * 100 : 0)}%`,
                      }}
                    />
                  </div>
                  <div className="mt-1.5 flex justify-between text-[9px] font-bold text-slate-400">
                    <span>
                      {ar ? "سُدد" : "Repaid"} {money(totals.repaid, debt.currency)}
                      {repayments > 0
                        ? ` · ${repayments} ${ar ? "حركة" : "payment(s)"}`
                        : ""}
                    </span>
                    <span>
                      {totals.principal > 0
                        ? `${Math.round((totals.repaid / totals.principal) * 100)}%`
                        : "0%"}
                    </span>
                  </div>
                </div>

                {debt.notes && (
                  <p className="mt-3 text-[10px] text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/40 rounded-xl p-2.5 leading-relaxed">
                    {debt.notes}
                  </p>
                )}

                <div className="mt-4 flex items-center gap-2 flex-wrap">
                  {debt.status === "open" && totals.remaining > 0 && (
                    <button
                      type="button"
                      onClick={() => openRepay(debt)}
                      className="px-3.5 py-2 rounded-xl bg-brand-teal/10 text-teal-700 dark:text-brand-teal border border-brand-teal/20 text-[10px] font-black flex items-center gap-1.5 cursor-pointer hover:bg-brand-teal/20 transition-colors"
                    >
                      <Check className="w-3.5 h-3.5" />
                      {ar ? "تسجيل سداد" : "Record repayment"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEdit(debt)}
                    className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-black flex items-center gap-1.5 cursor-pointer hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    {ar ? "تعديل" : "Edit"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = debt.status !== "written_off";
                      setConfirm({
                        open: true,
                        title: next
                          ? ar
                            ? "إلغاء الدين"
                            : "Write off debt"
                          : ar
                            ? "إعادة فتح الدين"
                            : "Reopen debt",
                        message: next
                          ? ar
                            ? `سيُستبعد دين "${debt.person}" من المستحقات والمتأخرات. الحركات المالية تبقى في الدفتر.`
                            : `"${debt.person}" will be excluded from outstanding and overdue totals. Its ledger rows stay.`
                          : ar
                            ? `سيعود دين "${debt.person}" إلى قائمة المفتوحة.`
                            : `"${debt.person}" will return to the open list.`,
                        type: "warning",
                        onConfirm: async () => {
                          setConfirm((c) => ({ ...c, open: false }));
                          await writeOffDebt(debt.id, next);
                        },
                      });
                    }}
                    className="px-3 py-2 rounded-xl bg-amber-500/10 text-amber-700 dark:text-amber-400 text-[10px] font-black flex items-center gap-1.5 cursor-pointer hover:bg-amber-500/15 transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {debt.status === "written_off"
                      ? ar
                        ? "إعادة فتح"
                        : "Reopen"
                      : ar
                        ? "إلغاء"
                        : "Write off"}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setConfirm({
                        open: true,
                        title: ar ? "حذف الدين" : "Delete debt",
                        message: ar
                          ? `سيُنقل دين "${debt.person}" إلى السلة. تبقى حركات الإقراض والسداد في الدفتر كتاريخ مالي.`
                          : `"${debt.person}" will move to the trash. The lending and repayment rows stay in the ledger as history.`,
                        type: "danger",
                        onConfirm: async () => {
                          setConfirm((c) => ({ ...c, open: false }));
                          await deleteDebt(debt.id);
                        },
                      })
                    }
                    className="ms-auto p-2 rounded-xl text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer transition-colors"
                    title={ar ? "حذف" : "Delete"}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / edit modal */}
      {showForm && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between gap-3 p-5 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                <HandCoins className="w-4 h-4 text-brand-teal" />
                {editing
                  ? ar
                    ? "تعديل الدين"
                    : "Edit debt"
                  : ar
                    ? "إضافة دين"
                    : "Add debt"}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowForm(false);
                  setEditing(null);
                }}
                className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-5 space-y-4">
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 dark:bg-slate-950 rounded-2xl">
                {(
                  [
                    { id: "owed_to_me", label: ar ? "لي عند الناس" : "Owed to me" },
                    { id: "i_owe", label: ar ? "عليّ للناس" : "I owe" },
                  ] as { id: Direction; label: string }[]
                ).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    disabled={!!editing}
                    onClick={() =>
                      setForm((f) => ({ ...f, direction: option.id }))
                    }
                    className={`py-2.5 rounded-xl text-[11px] font-black transition-all ${
                      form.direction === option.id
                        ? "bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs"
                        : "text-slate-500 dark:text-slate-400"
                    } ${editing ? "cursor-not-allowed opacity-70" : "cursor-pointer"}`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-black text-slate-500 dark:text-slate-400">
                    {ar ? "الشخص / الجهة" : "Person / party"}
                  </span>
                  <input
                    required
                    value={form.person}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, person: e.target.value }))
                    }
                    className="glass-input px-3.5 py-3 text-sm rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-teal/50 dark:text-white"
                    placeholder={ar ? "مثال: عبدالرحمن" : "e.g. Abdulrahman"}
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-black text-slate-500 dark:text-slate-400">
                    {ar ? "المبلغ" : "Amount"}
                  </span>
                  <div className="flex gap-2">
                    <input
                      required
                      type="number"
                      step="0.01"
                      min="0"
                      value={form.amount}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, amount: e.target.value }))
                      }
                      className="w-full glass-input px-3.5 py-3 text-sm rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-teal/50 dark:text-white"
                      placeholder="0.00"
                    />
                    <select
                      value={form.currency}
                      disabled={!!editing}
                      onChange={(e) => {
                        const currency = e.target.value as "LYD" | "USD";
                        const wallet = defaultWallet(currency);
                        setForm((f) => ({
                          ...f,
                          currency,
                          walletId: wallet?.id || "",
                        }));
                      }}
                      className="glass-input px-3 py-3 text-sm rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-teal/50 dark:text-white disabled:opacity-60"
                    >
                      <option value="LYD">LYD</option>
                      <option value="USD">USD</option>
                    </select>
                  </div>
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-black text-slate-500 dark:text-slate-400">
                    {ar ? "المحفظة" : "Wallet"}
                  </span>
                  <select
                    value={form.walletId}
                    onChange={(e) => {
                      const wallet = wallets.find((w) => w.id === e.target.value);
                      setForm((f) => ({
                        ...f,
                        walletId: e.target.value,
                        currency: wallet?.currency || f.currency,
                      }));
                    }}
                    className="glass-input px-3.5 py-3 text-sm rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-teal/50 dark:text-white"
                  >
                    <option value="">{ar ? "اختر محفظة" : "Choose a wallet"}</option>
                    {walletOptions.map((wallet) => (
                      <option key={wallet.id} value={wallet.id}>
                        {wallet.name}
                      </option>
                    ))}
                  </select>
                  {walletOptions.length === 0 && (
                    <span className="text-[9px] font-bold text-rose-500">
                      {ar
                        ? "لا توجد محفظة بهذه العملة. أضف محفظة أولاً."
                        : "No wallet in this currency. Add one first."}
                    </span>
                  )}
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-black text-slate-500 dark:text-slate-400">
                    {ar ? "تاريخ الحركة" : "Movement date"}
                  </span>
                  <input
                    type="date"
                    disabled={!!editing}
                    value={form.date}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, date: e.target.value }))
                    }
                    className="glass-input px-3.5 py-3 text-sm rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-teal/50 dark:text-white disabled:opacity-60"
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-[10px] font-black text-slate-500 dark:text-slate-400">
                    {ar ? "تاريخ الاستحقاق (اختياري)" : "Due date (optional)"}
                  </span>
                  <input
                    type="date"
                    value={form.dueDate}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, dueDate: e.target.value }))
                    }
                    className="glass-input px-3.5 py-3 text-sm rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-teal/50 dark:text-white"
                  />
                </label>
              </div>

              <label className="flex flex-col gap-1.5">
                <span className="text-[10px] font-black text-slate-500 dark:text-slate-400">
                  {ar ? "ملاحظات" : "Notes"}
                </span>
                <textarea
                  rows={3}
                  value={form.notes}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, notes: e.target.value }))
                  }
                  className="glass-input px-3.5 py-3 text-sm rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-teal/50 dark:text-white resize-none"
                  placeholder={ar ? "اختياري" : "Optional"}
                />
              </label>

              {editing && (
                <p className="text-[10px] font-bold text-slate-400 leading-relaxed">
                  {ar
                    ? "تغيير المبلغ يعدّل حركة الإقراض/الاقتراض الأصلية. السدادات المسجلة تبقى كما هي."
                    : "Changing the amount updates the original lending/borrowing row. Recorded repayments stay as they are."}
                </p>
              )}

              {formError && (
                <p className="text-[11px] font-bold text-rose-500 bg-rose-50 dark:bg-rose-950/30 rounded-xl p-2.5">
                  {formError}
                </p>
              )}

              <div className="flex justify-end gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowForm(false);
                    setEditing(null);
                  }}
                  className="px-5 py-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-extrabold text-xs rounded-xl cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-7 py-3 bg-brand-slate text-white dark:bg-white dark:text-brand-slate hover:opacity-90 font-extrabold text-xs rounded-xl cursor-pointer transition-all shadow-md disabled:opacity-60"
                >
                  {t.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Repayment modal */}
      {repaying && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between gap-3 p-5 border-b border-slate-100 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-black text-slate-900 dark:text-white">
                  {ar ? "تسجيل سداد" : "Record repayment"}
                </h3>
                <p className="text-[10px] font-bold text-slate-400 mt-0.5">
                  {repaying.person} · {repaying.currency}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRepaying(null)}
                className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleRepay} className="p-5 space-y-4">
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-950/60 border border-slate-100 dark:border-slate-800 p-3 flex items-center justify-between">
                <span className="text-[10px] font-black text-slate-500 dark:text-slate-400">
                  {ar ? "المتبقي" : "Remaining"}
                </span>
                <span className="text-sm font-black font-mono tabular-nums text-slate-900 dark:text-white">
                  {money(debtTotals(repaying, incomes, expenses).remaining, repaying.currency)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1.5 col-span-2">
                  <span className="text-[10px] font-black text-slate-500 dark:text-slate-400">
                    {ar ? "المبلغ المسدد" : "Repayment amount"}
                  </span>
                  <input
                    required
                    type="number"
                    step="0.01"
                    min="0"
                    value={repayAmount}
                    onChange={(e) => setRepayAmount(e.target.value)}
                    className="glass-input px-3.5 py-3 text-sm rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-teal/50 dark:text-white"
                  />
                </label>

                <label className="flex flex-col gap-1.5 col-span-2">
                  <span className="text-[10px] font-black text-slate-500 dark:text-slate-400">
                    {repaying.direction === "owed_to_me" ? (ar ? "إلى محفظة" : "Into wallet") : (ar ? "من محفظة" : "From wallet")}
                  </span>
                  <select
                    value={repayWalletId}
                    onChange={(e) => setRepayWalletId(e.target.value)}
                    className="glass-input px-3.5 py-3 text-sm rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-teal/50 dark:text-white"
                  >
                    <option value="">
                      {ar ? "اختر محفظة" : "Choose a wallet"}
                    </option>
                    {repayWalletOptions.map((wallet) => (
                      <option key={wallet.id} value={wallet.id}>
                        {wallet.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1.5 col-span-2">
                  <span className="text-[10px] font-black text-slate-500 dark:text-slate-400">
                    {ar ? "التاريخ" : "Date"}
                  </span>
                  <input
                    type="date"
                    value={repayDate}
                    onChange={(e) => setRepayDate(e.target.value)}
                    className="glass-input px-3.5 py-3 text-sm rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-teal/50 dark:text-white"
                  />
                </label>

                <label className="flex flex-col gap-1.5 col-span-2">
                  <span className="text-[10px] font-black text-slate-500 dark:text-slate-400">
                    {ar ? "ملاحظات" : "Notes"}
                  </span>
                  <input
                    value={repayNotes}
                    onChange={(e) => setRepayNotes(e.target.value)}
                    className="glass-input px-3.5 py-3 text-sm rounded-xl focus:outline-none focus:ring-2 focus:ring-brand-teal/50 dark:text-white"
                    placeholder={ar ? "اختياري" : "Optional"}
                  />
                </label>
              </div>

              {repayError && (
                <p className="text-[11px] font-bold text-rose-500 bg-rose-50 dark:bg-rose-950/30 rounded-xl p-2.5">
                  {repayError}
                </p>
              )}

              <div className="flex justify-end gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setRepaying(null)}
                  className="px-5 py-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-extrabold text-xs rounded-xl cursor-pointer"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-7 py-3 bg-brand-slate text-white dark:bg-white dark:text-brand-slate hover:opacity-90 font-extrabold text-xs rounded-xl cursor-pointer transition-all shadow-md disabled:opacity-60 flex items-center gap-2"
                >
                  <Check className="w-4 h-4" />
                  {t.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        isOpen={confirm.open}
        onClose={() => setConfirm((c) => ({ ...c, open: false }))}
        onConfirm={confirm.onConfirm}
        title={confirm.title}
        message={confirm.message}
        type={confirm.type}
      />
    </div>
  );
};
