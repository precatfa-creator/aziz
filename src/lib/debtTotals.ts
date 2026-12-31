/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Debt arithmetic, kept out of the screen so the same numbers feed the debt
 * list, the dashboard strip and the backup/restore checks.
 *
 * A debt's principal does not move when it is repaid: the original amount stays
 * the record of what was lent/borrowed. Linked rows with `debtRole` of
 * 'repayment' are the only ones that reduce what is still owed. The linked
 * principal row exists so the wallet movement has a home, not so it can settle
 * the debt on creation.
 */

import type { Debt, Expense, Income } from '../types.ts';
import { roundMoney } from './walletBalance.ts';

export type DebtCurrency = 'LYD' | 'USD';

export interface DebtTotals {
  principal: number;
  repaid: number;
  remaining: number;
}

export interface DebtSummary {
  owedToMe: Record<DebtCurrency, number>;
  iOwe: Record<DebtCurrency, number>;
  overdueCount: number;
  openCount: number;
}

/** A stable YYYY-MM-DD in the user's local time zone, not UTC. */
export const localDateString = (date = new Date()): string =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;

const repaymentRows = (debt: Debt, incomes: Income[], expenses: Expense[]) =>
  (debt.direction === 'owed_to_me' ? incomes : expenses).filter(
    (row) => row.debtId === debt.id && row.debtRole === 'repayment' && !('isRefunded' in row && row.isRefunded),
  );

export function debtRepaid(debt: Debt, incomes: Income[], expenses: Expense[]): number {
  return roundMoney(
    repaymentRows(debt, incomes, expenses).reduce((sum, row) => sum + row.amount, debt.legacyRepaid ?? 0),
  );
}

export function debtTotals(
  debt: Debt,
  incomes: Income[],
  expenses: Expense[],
): DebtTotals {
  const repaid = debtRepaid(debt, incomes, expenses);
  return {
    principal: debt.amount,
    repaid,
    // Overpayment is possible if a row was edited after the fact; the debt is
    // settled at zero rather than showing a negative amount still owed.
    remaining: Math.max(0, roundMoney(debt.amount - repaid)),
  };
}

export function debtRepaymentCount(
  debt: Debt,
  incomes: Income[],
  expenses: Expense[],
): number {
  return repaymentRows(debt, incomes, expenses).length;
}

export function isDebtOverdue(debt: Debt, today = localDateString()): boolean {
  return debt.status === 'open' && !!debt.dueDate && debt.dueDate.slice(0, 10) < today;
}

/**
 * Only open debts contribute. A settled debt has nothing left by definition;
 * a written-off one was deliberately removed from what the user expects back
 * or plans to pay, so counting it would overstate either side.
 */
export function debtSummary(
  debts: Debt[],
  incomes: Income[],
  expenses: Expense[],
  today = localDateString(),
): DebtSummary {
  const summary: DebtSummary = {
    owedToMe: { LYD: 0, USD: 0 },
    iOwe: { LYD: 0, USD: 0 },
    overdueCount: 0,
    openCount: 0,
  };

  for (const debt of debts) {
    if (debt.status !== 'open') continue;
    const { remaining } = debtTotals(debt, incomes, expenses);
    summary.openCount += 1;
    if (debt.direction === 'owed_to_me') summary.owedToMe[debt.currency] += remaining;
    else summary.iOwe[debt.currency] += remaining;
    if (isDebtOverdue(debt, today)) summary.overdueCount += 1;
  }

  summary.owedToMe.LYD = roundMoney(summary.owedToMe.LYD);
  summary.owedToMe.USD = roundMoney(summary.owedToMe.USD);
  summary.iOwe.LYD = roundMoney(summary.iOwe.LYD);
  summary.iOwe.USD = roundMoney(summary.iOwe.USD);
  return summary;
}
