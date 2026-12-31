/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { Currency } from './walletBalance.ts';

export const currencySymbol = (c: Currency, ar: boolean) => (c === 'USD' ? '$' : ar ? 'د.ل' : 'LYD');

/**
 * An already formatted number with its currency. Arabic reads "60.00 د.ل" right
 * to left: number first, the symbol after it on the left. An RTL isolate keeps
 * that order even inside an LTR cell, and the inner LTR isolate keeps the sign
 * in front of the digits.
 */
export const withCurrency = (num: string, c: Currency, ar: boolean) =>
  ar && c === 'LYD' ? `\u2067\u2066${num}\u2069 ${currencySymbol(c, ar)}\u2069` : `${num} ${currencySymbol(c, ar)}`;

/** 1,234.50 with a real minus sign, for print. */
export const fixed2 = (v: number) =>
  `${v < 0 ? '−' : ''}${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
