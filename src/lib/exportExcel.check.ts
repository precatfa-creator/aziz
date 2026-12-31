/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Self-check for the Excel export. Run: npx tsx src/lib/exportExcel.check.ts
 */

import assert from 'node:assert';
import * as XLSX from 'xlsx';
import { buildWorkbook, excelDate } from './exportExcel.ts';
import { buildFinanceReport } from './financeReport.ts';

const at = new Date('2026-01-01T00:00:00Z');
const wallets = [{ id: 'w', userId: 'u', name: 'بطاقة', initialBalance: 10, currency: 'LYD', createdAt: at }] as any;
const base = { currency: 'LYD', walletId: 'w', createdAt: at, categoryId: 'c' };
const incomes = [{ ...base, id: 'i', amount: 1234.5, title: '=1+1', date: '2026-01-31T23:45', notes: 'line one\nline "two", three' }] as any;
const expenses = [{ ...base, id: 'e', amount: 5, title: 'loan', date: '2026-02-01', debtRole: 'principal', debtId: 'd' }] as any;
const categories = [{ id: 'c', name: 'طعام / Food' }] as any;
const report = buildFinanceReport({ wallets, incomes, expenses, categories, from: '', to: '', rate: 5, today: '2026-02-02' });

const blob = await buildWorkbook({ incomes, expenses, wallets, categories, report, ar: true });
const book = XLSX.read(await blob.arrayBuffer(), { cellNF: true });
assert.deepStrictEqual(book.SheetNames, ['المعاملات', 'حسب الفترة', 'حسب التصنيف', 'المحافظ']);
const s = book.Sheets['المعاملات'];
assert.strictEqual(s.D2.v, 1234.5, 'an amount stays a number');
assert.strictEqual(s.C2.t, 's', 'a title that looks like a formula stays text');
assert.strictEqual(s.C2.f, undefined);
assert.strictEqual(s.I2.v, incomes[0].notes, 'line breaks and commas stay inside one cell');
assert.strictEqual(s.B3.v, 'دين', 'lent money is a debt, not an expense');
assert.strictEqual(s.A2.w, '2026-01-31 23:45');
assert.strictEqual(excelDate('2026-01-01').v, 46023);
assert.strictEqual(book.Sheets['المحافظ'].F2.v, 1239.5);

console.log('exportExcel.check: ok');
