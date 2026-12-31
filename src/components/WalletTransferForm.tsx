/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useEffect, useRef, useState } from 'react';
import { ArrowRightLeft } from 'lucide-react';
import { useApp, type WalletTransferPair } from '../context/AppContext';
import type { Wallet } from '../types';
import { localDateString } from '../lib/debtTotals';
import { roundMoney, walletBalance } from '../lib/walletBalance';
import { fixed2 } from '../lib/money';

const compartment = (cash: boolean, ar: boolean) =>
  cash ? (ar ? 'نقداً في اليد' : 'Cash in hand') : (ar ? 'على البطاقة' : 'On card');

export function transferRoute({ outgoing, incoming }: WalletTransferPair, wallets: Wallet[], ar: boolean) {
  const cashOnly = (id?: string) => wallets.find(w => w.id === id)?.isCard === false;
  const from = compartment(cashOnly(outgoing.walletId) || outgoing.expenseKind === 'cash_spend', ar);
  const to = compartment(cashOnly(incoming.walletId) || incoming.incomeKind === 'cash', ar);
  return ar ? `${from} ← ${to}` : `${from} → ${to}`;
}

type Props = { pair?: WalletTransferPair; onClose: () => void };
const field = 'glass-input w-full min-w-0 px-3 py-2.5 text-sm rounded-xl dark:bg-slate-900 dark:text-white focus:ring-2 focus:ring-sky-500';
const label = 'flex flex-col gap-1.5 min-w-0 text-xs font-bold text-slate-600 dark:text-slate-300';

export function WalletTransferForm({ pair, onClose }: Props) {
  const { language, t, wallets, incomes, expenses, addTransfer } = useApp();
  const ar = language === 'ar';
  const [sourceId, setSource] = useState(pair?.outgoing.walletId ?? '');
  const [destId, setDest] = useState(pair?.incoming.walletId ?? '');
  const [fromCash, setFromCash] = useState(pair?.outgoing.expenseKind === 'cash_spend');
  const [toCash, setToCash] = useState(pair?.incoming.incomeKind === 'cash');
  const [amount, setAmount] = useState(pair ? String(pair.outgoing.amount) : '');
  const [date, setDate] = useState(() => pair?.outgoing.date.slice(0, 10) || localDateString());
  const [time, setTime] = useState(() => pair ? pair.outgoing.date.slice(11, 16) : new Date().toTimeString().slice(0, 5));
  const [notes, setNotes] = useState(pair?.outgoing.notes ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // Undo both original legs before showing balances or validating an edit.
  const balances = React.useMemo(() => {
    const credits = pair ? incomes.filter(i => i.id !== pair.incoming.id) : incomes;
    const debits = pair ? expenses.filter(e => e.id !== pair.outgoing.id) : expenses;
    return new Map(wallets.map(w => [w.id, walletBalance(w, credits, debits)]));
  }, [wallets, incomes, expenses, pair]);
  const source = wallets.find(w => w.id === sourceId);
  const dest = wallets.find(w => w.id === destId);
  const balance = balances.get(sourceId);
  const payCash = source?.isCard === false || fromCash;
  const receiveCash = dest?.isCard === false || toCash;
  const available = balance ? roundMoney(payCash ? balance.inCash : balance.onCard) : 0;
  const insufficient = ar ? 'الرصيد غير كافٍ في المصدر المحدد. راجع رصيد البطاقة والنقد.' : 'Insufficient funds in the selected source. Check card and cash balances.';
  const different = source && dest && source.currency !== dest.currency;
  const currencyError = ar ? 'العملتان مختلفتان. استخدم تبويب الصرافة في المعاملات.' : 'Currencies differ. Use Exchange in Transactions.';

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving || !source || !dest) return;
    if (source.id === dest.id) return setError(ar ? 'اختر محفظتين مختلفتين.' : 'Choose two different wallets.');
    if (different) return setError(currencyError);
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0 || value > available) return setError(insufficient);
    setSaving(true);
    setError('');
    try {
      await addTransfer({
        fromWalletId: source.id, toWalletId: dest.id, fromAmount: value, toAmount: value,
        fromCurrency: source.currency, toCurrency: dest.currency,
        fromKind: payCash ? 'cash_spend' : 'wallet_spend', toKind: receiveCash ? 'cash' : 'card',
        date: time ? `${date}T${time}` : date, notes,
        titleOut: ar ? `تحويل مالي إلى ${dest.name}` : `Transfer to ${dest.name}`,
        titleIn: ar ? `تحويل مالي قادم من ${source.name}` : `Transfer from ${source.name}`,
      }, pair);
      onClose();
    } catch (e) {
      const reason = e instanceof Error ? e.message : '';
      setError(reason === 'insufficient_compartment_balance' ? insufficient :
        reason === 'transfer_changed' ? (ar ? 'تغيّر التحويل. حدّث الصفحة وافتحه مجدداً.' : 'Transfer changed. Refresh and reopen it.') : t.transferError);
      setSaving(false);
    }
  }

  function side(out: boolean) {
    const wallet = out ? source : dest;
    const title = out ? (ar ? 'يُخصم من' : 'Deduct from') : (ar ? 'يصل إلى' : 'Arrives as');
    return (
      <div className="min-w-0 space-y-3">
        <label className={label}>
          {out ? t.fromWallet : t.toWallet}
          <select className={field} required value={out ? sourceId : destId} onChange={e => {
            if (out) { setSource(e.target.value); setFromCash(false); }
            else { setDest(e.target.value); setToCash(false); }
          }}>
            <option value="" disabled>{ar ? 'اختر محفظة' : 'Select wallet'}</option>
            {wallets.map(w => (
              <option key={w.id} value={w.id}>{w.name} · {fixed2(balances.get(w.id)!.total)} {w.currency}</option>
            ))}
          </select>
        </label>
        {wallet && (
          <label className={label}>
            {title}
            <select className={field} disabled={wallet.isCard === false}
              value={(out ? payCash : receiveCash) ? 'cash' : 'card'}
              onChange={e => (out ? setFromCash : setToCash)(e.target.value === 'cash')}>
              {wallet.isCard !== false && <option value="card">{compartment(false, ar)}{out && balance && ' · ' + fixed2(balance.onCard)}</option>}
              <option value="cash">{compartment(true, ar)}{out && balance && ' · ' + fixed2(balance.inCash)}</option>
            </select>
          </label>
        )}
      </div>
    );
  }

  return (
    <form onSubmit={submit} onChange={() => setError('')} className="space-y-4" aria-busy={saving} dir={ar ? 'rtl' : 'ltr'}>
      <h3 id="transfer-heading" className="flex items-center gap-2 text-lg font-black dark:text-white">
        <ArrowRightLeft className="w-5 h-5 text-sky-500" />
        {pair ? (ar ? 'تعديل التحويل' : 'Edit transfer') : t.transferMoney}
      </h3>
      {pair && <p className="text-xs text-slate-500 dark:text-slate-300">
        {ar ? 'الأرصدة المعروضة تستثني هذا التحويل. سيُحفظ التعديل في المحفظتين معاً.' : 'Balances exclude this transfer. Saving updates both wallets together.'}
      </p>}
      <fieldset disabled={saving} className="grid grid-cols-1 sm:grid-cols-2 gap-4 min-w-0">
        {side(true)}
        {side(false)}
        <div className="space-y-1 min-w-0">
          <label className={label}>{t.transferAmount}
            <input type="number" inputMode="decimal" required min="0.01" step="any" value={amount}
              onChange={e => setAmount(e.target.value)} className={field} placeholder="0.00" />
          </label>
          {source && <button type="button" disabled={available <= 0} onClick={() => { setAmount(String(available)); setError(''); }}
            className="py-1 text-xs font-bold text-sky-700 dark:text-sky-300 disabled:text-slate-500 cursor-pointer">
            {available > 0 ? (ar ? 'استخدم المتاح' : 'Use available') : (ar ? 'المتاح' : 'Available')} · <bdi>{fixed2(available)} {source.currency}</bdi>
          </button>}
        </div>
        <div className="grid grid-cols-[3fr_2fr] gap-2 min-w-0">
          <label className={label}>{t.transferDate}
            <input className={field} type="date" required value={date} onChange={e => setDate(e.target.value)} />
          </label>
          <label className={label}>{t.transferTime}
            <input className={field} type="time" required={!pair} value={time} onChange={e => setTime(e.target.value)} />
          </label>
        </div>
        <label className={label + ' sm:col-span-2'}>{t.transferNotes}
          <input className={field} value={notes} onChange={e => setNotes(e.target.value)} />
        </label>
      </fieldset>
      {(error || different) && <p role="alert" className="text-sm font-bold text-rose-600 dark:text-rose-300">{error || currencyError}</p>}
      <div className="flex justify-end gap-3">
        <button type="button" disabled={saving} onClick={onClose} className="px-5 py-3 rounded-xl text-sm font-bold bg-slate-100 dark:bg-slate-800 dark:text-white cursor-pointer">{t.cancel}</button>
        <button type="submit" disabled={saving || different} className="px-8 py-3 rounded-xl text-sm font-bold bg-sky-700 text-white disabled:opacity-60 cursor-pointer">{saving ? '…' : t.save}</button>
      </div>
    </form>
  );
}

export function WalletTransferDialog(props: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby="transfer-heading" onCancel={event => {
      if (event.currentTarget.querySelector('[aria-busy="true"]')) event.preventDefault();
      else props.onClose();
    }}
      className="m-auto w-[94vw] max-w-xl max-h-[90dvh] overflow-y-auto rounded-3xl bg-white dark:bg-slate-900 p-5 backdrop:bg-black/50">
      <WalletTransferForm {...props} />
    </dialog>
  );
}
