/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Round-trip check: what `buildBackup` writes must be exactly what
 * `restoreBackup` can read back. A backup file that silently fails to restore
 * is the worst outcome this feature has, and nothing else tests the two halves
 * against each other.
 *
 * Run: node --experimental-strip-types src/lib/backupRoundTrip.check.ts
 */

import assert from 'node:assert';
import { buildBackup } from './exportBackup.ts';
import { restoreBackup } from './restoreBackup.ts';

// Minimal supabase stub: records inserts, swallows deletes/updates.
function stubClient() {
  const inserted: Record<string, any[]> = {};
  const client: any = {
    from(table: string) {
      return {
        insert(rows: any[]) {
          (inserted[table] ||= []).push(...rows);
          return Promise.resolve({ error: null });
        },
        delete: () => ({ eq: () => Promise.resolve({ error: null }) }),
        update: () => ({ eq: () => Promise.resolve({ error: null }) }),
      };
    },
    storage: {
      from: (bucket: string) => ({
        upload(path: string, blob: Blob, opts: any) {
          (inserted[`storage:${bucket}`] ||= []).push({ path, size: blob.size, contentType: opts.contentType });
          return Promise.resolve({ error: null });
        },
      }),
    },
  };
  return { client, inserted };
}

const now = new Date();
const input = {
  profile: {
    uid: 'u1',
    name: 'Omar',
    email: 'o@example.com',
    preferredLanguage: 'ar',
    preferredCurrency: 'LYD',
    exchangeRateUSD_LYD: 6.15,
    defaultExpenseWalletId: 'w1',
    createdAt: now,
    updatedAt: now,
  },
  language: 'ar',
  currency: 'LYD',
  exchangeRate: 6.15,
  theme: 'dark',
  wallets: [
    { id: 'w1', userId: 'u1', name: 'Cash', initialBalance: 500, currency: 'LYD', color: 'emerald', icon: 'Wallet', createdAt: now, updatedAt: now },
  ],
  categories: [
    { id: 'c1', userId: 'u1', name: 'طعام / Food', type: 'expense', color: 'rose', icon: 'Utensils', isArchived: false, createdAt: now },
    { id: 'c2', userId: 'u1', name: 'راتب / Salary', type: 'income', color: 'emerald', icon: 'Coins', isArchived: false, parentId: 'c1', createdAt: now },
  ],
  incomes: [
    { id: 'i1', userId: 'u1', amount: 20, currency: 'LYD', title: 'Salary', date: '2026-01-01', categoryId: 'c2', walletId: 'w1', notes: 'monthly', projectId: 'pr1', debtId: 'd1', debtRole: 'repayment', createdAt: now, updatedAt: now },
    { id: 'i2', userId: 'u1', amount: 100, currency: 'USD', title: 'صرافة', date: '2026-01-04', categoryId: 'c2', walletId: 'w1', transferId: 'tr1', incomeKind: 'cash', createdAt: now, updatedAt: now },
  ],
  expenses: [
    { id: 'e1', userId: 'u1', amount: 40, currency: 'LYD', title: 'Lunch', date: '2026-01-02', categoryId: 'c1', walletId: 'w1', isRefunded: false, hiddenFromViewers: true, splitId: 's1', projectId: 'pr1', projectSettled: true, debtId: 'd1', debtRole: 'principal', createdAt: now, updatedAt: now },
    { id: 'e2', userId: 'u1', amount: 500, currency: 'LYD', title: 'سحب نقدي', date: '2026-01-03', categoryId: 'c1', walletId: 'w1', expenseKind: 'cash_withdrawal', createdAt: now, updatedAt: now },
    { id: 'e3', userId: 'u1', amount: 912, currency: 'LYD', title: 'صرافة', date: '2026-01-04', categoryId: 'c1', walletId: 'w1', transferId: 'tr1', createdAt: now, updatedAt: now },
    { id: 'e4', userId: 'u1', amount: 900, currency: 'LYD', title: 'Lunch', date: '2026-01-02', categoryId: 'c1', splitId: 's1', externalSource: 'Gold', createdAt: now, updatedAt: now },
  ],
  plannedPurchases: [
    { id: 'p1', userId: 'u1', itemName: 'Laptop', expectedPrice: 3000, currency: 'LYD', priority: 'high', categoryId: 'c1', isPurchased: false, createdAt: now, updatedAt: now },
  ],
  debts: [
    { id: 'd1', userId: 'u1', direction: 'owed_to_me', person: 'Ali', amount: 50, legacyRepaid: 10, currency: 'LYD', dueDate: '2026-02-01', status: 'open', notes: 'lent', createdAt: now, updatedAt: now },
  ],
  savingsGroups: [
    { id: 'g1', userId: 'u1', name: 'Jamiya', currency: 'LYD', totalAmount: 6000, numMembers: 6, paymentPerMember: 1000, paymentCycle: 'monthly', startDate: '2026-01-01', members: [], receivingOrder: [], isArchived: false, createdAt: now, updatedAt: now },
  ],
  projects: [
    { id: 'pr1', userId: 'u1', name: 'بضاعة الصين', description: '', notes: [{ id: 'n1', date: '2026-01-05', text: 'وصلت الميناء' }], attachments: [{ id: 'a1', path: 'data:application/pdf;base64,JVBERi0=', name: 'Invoice.pdf', type: 'application/pdf', size: 5, date: '2026-01-06' }], entries: [{ id: 'e1', kind: 'expense', amount: 250, currency: 'USD', title: 'شحن', date: '2026-01-07', settled: true }], isShared: true, isArchived: false, createdAt: now, updatedAt: now },
    { id: 'pr2', userId: 'u1', name: 'الشحنة الأولى', description: '', parentId: 'pr1', logoUrl: 'data:image/jpeg;base64,AAAA', notes: [], attachments: [], isArchived: false, createdAt: now, updatedAt: now },
  ],
} as any;

const backup = buildBackup(input);

// Survives serialisation — this is what actually lands on disk.
const onDisk = JSON.parse(JSON.stringify(backup));
assert.equal(onDisk.app, 'aziz');
assert.ok(onDisk.exportedAt, 'exportedAt missing');

const { client, inserted } = stubClient();
const result = await restoreBackup(onDisk, 'u2', client);

// Every collection makes it back with the right count.
assert.deepEqual(result, {
  wallets: 1,
  categories: 2,
  incomes: 2,
  expenses: 4,
  debts: 1,
  plannedPurchases: 1,
  savingsGroups: 1,
  projects: 2,
});

// Field mapping actually resolved — not just row counts. A camelCase/snake_case
// mismatch would leave these null while the counts still looked right.
assert.equal(inserted.wallets[0].name, 'Cash');
assert.equal(inserted.wallets[0].initial_balance, 500);
assert.equal(inserted.wallets[0].user_id, 'u2');
assert.equal(inserted.incomes[0].title, 'Salary');
assert.equal(inserted.incomes[0].amount, 20);
assert.equal(inserted.expenses[0].amount, 40);
// A withdrawal that restores without its kind comes back as real spending and
// silently takes the cash it produced off the wallet's total.
assert.equal(inserted.expenses[0].expense_kind, null);
assert.equal(inserted.expenses[1].expense_kind, 'cash_withdrawal');

// An exchange whose legs restore unpaired becomes a real expense next to a real
// income: the same money reported as both earned and spent. Both legs must land
// on one id, and it must be a fresh one — restoring the same backup twice has to
// produce two independent pairs, not four rows sharing two ids.
const outLeg = inserted.expenses[2];
const inLeg = inserted.incomes[1];
assert.ok(outLeg.transfer_id, 'the paying leg lost its transfer id');
assert.equal(outLeg.transfer_id, inLeg.transfer_id, 'the two legs came back unpaired');
assert.notEqual(outLeg.transfer_id, 'tr1', 'transfer id was reused rather than remapped');
assert.equal(inserted.expenses[0].transfer_id, null, 'an ordinary expense gained a pairing');
assert.equal(inserted.incomes[0].transfer_id, null, 'an ordinary income gained a pairing');
// A split purchase comes back as one purchase with a fresh shared id, and its
// outside part keeps its source.
assert.equal(inserted.expenses[0].split_id, inserted.expenses[3].split_id, 'split parts came back unlinked');
assert.equal(inserted.expenses[1].split_id, null, 'an ordinary expense joined a split');
assert.notEqual(inserted.expenses[0].split_id, 's1', 'split id was reused rather than remapped');
assert.equal(inserted.expenses[3].external_source, 'Gold', 'outside source lost on restore');
assert.equal(inserted.expenses[3].wallet_id, null, 'an outside part gained a wallet');
assert.equal(inserted.expenses[0].external_source, null);
// Drop this and cash that was received comes back on the card.
assert.equal(inserted.incomes[1].income_kind, 'cash', 'cash income restored onto the card');
assert.equal(inserted.incomes[0].income_kind, undefined, 'a card income must restore exactly as before');
// Drop this and a restore quietly un-hides every row the owner kept from viewers.
assert.equal(inserted.expenses[0].hidden_from_viewers, true, 'hidden-from-viewers flag lost on restore');
assert.equal(inserted.expenses[1].hidden_from_viewers, null);
assert.equal(inserted.wallets[0].is_card, true, 'a pre-setting backup wallet must restore as a card');
assert.equal(inserted.wallets[0].count_in_total, true, 'a pre-setting backup wallet must keep counting');
assert.equal(inserted.future_purchases[0].item_name, 'Laptop');
assert.equal(inserted.savings_groups[0].total_amount, 6000);

// A debt and the ledger rows linked to it must keep pointing at each other
// after the ids are remapped. A debt restored without its rows (or the reverse)
// would lose what was repaid and silently reopen a settled obligation.
const debtId = inserted.debts[0].id;
assert.notEqual(debtId, 'd1', 'debt id was reused rather than remapped');
assert.equal(inserted.debts[0].legacy_repaid, 10);
assert.equal(inserted.debts[0].person, 'Ali');
assert.equal(inserted.debts[0].due_date, '2026-02-01');
assert.equal(inserted.expenses[0].debt_id, debtId, 'principal row lost its debt');
assert.equal(inserted.expenses[0].debt_role, 'principal');
assert.equal(inserted.incomes[0].debt_id, debtId, 'repayment row lost its debt');
assert.equal(inserted.incomes[0].debt_role, 'repayment');
assert.equal(inserted.expenses[1].debt_id, null, 'an ordinary expense joined a debt');

// Foreign keys were remapped to the new uuids, not left pointing at old ids.
const walletId = inserted.wallets[0].id;
const foodId = inserted.categories.find((c: any) => c.name.includes('Food')).id;
assert.equal(inserted.incomes[0].wallet_id, walletId);
assert.equal(inserted.expenses[0].category_id, foodId);
assert.equal(inserted.future_purchases[0].category_id, foodId);
assert.notEqual(walletId, 'w1');

// A restored row still belongs to its project, under the project's new id.
const projectId = inserted.projects[0].id;
assert.notEqual(projectId, 'pr1', 'project id was reused rather than remapped');
assert.equal(inserted.expenses[0].project_id, projectId, 'expense fell out of its project');
assert.equal(inserted.incomes[0].project_id, projectId, 'income fell out of its project');
assert.equal(inserted.expenses[1].project_id, null, 'an unlinked expense joined a project');
assert.equal(inserted.projects[1].parent_id, projectId, 'sub-project lost its parent');
assert.equal(inserted.projects[0].parent_id, null);
assert.equal(inserted.projects[1].logo_url, 'data:image/jpeg;base64,AAAA', 'project logo lost on restore');
assert.equal(inserted.projects[0].logo_url, null);
// An inlined attachment is uploaded under the restoring user, not kept inline.
const restoredFile = inserted.projects[0].attachments[0];
assert.match(restoredFile.path, /^u2\/[0-9a-f-]{36}\.pdf$/, 'attachment not re-uploaded under the new user');
assert.equal(restoredFile.name, 'Invoice.pdf');
assert.deepEqual(inserted['storage:project-files'], [{ path: restoredFile.path, size: 5, contentType: 'application/pdf' }]);
assert.equal(inserted.projects[0].notes[0].text, 'وصلت الميناء', 'project steps lost on restore');
assert.equal(inserted.projects[0].entries[0].amount, 250, 'project-only entries lost on restore');
assert.deepEqual(inserted.projects[1].entries, [], 'a backup without entries must restore an empty list');
assert.equal(inserted.projects[0].is_shared, true, 'shared project restored unshared');
assert.equal(inserted.projects[1].is_shared, undefined, 'unshared project must not send the column');
assert.equal(inserted.projects[0].entries[0].settled, true, 'entry done flag lost on restore');
assert.equal(inserted.expenses[0].project_settled, true, 'expense done flag lost on restore');
assert.equal(inserted.expenses[1].project_settled, undefined);

// Self-referencing category parent survives the remap.
const salary = inserted.categories.find((c: any) => c.name.includes('Salary'));
assert.equal(salary.parent_id, foodId);


const restored = stubClient();
const movement = { title: 'Cash', currency: 'LYD', date: '2026-01-01', amount: 5, isHistorical: true, isInternalImport: true };
await restoreBackup({ ...onDisk, incomes:[movement], expenses:[movement] }, 'u2', restored.client);
assert.equal(restored.inserted.incomes[0].is_internal_import,true);
assert.equal(restored.inserted.expenses[0].is_internal_import,true);

console.log('backupRoundTrip: all checks passed');
