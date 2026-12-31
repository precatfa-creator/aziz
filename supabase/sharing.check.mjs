// Run: node supabase/sharing.check.mjs
// Runs every migration against an in-memory Postgres with Supabase's auth /
// storage / realtime schemas stubbed, then exercises the sharing rules as
// owner, viewer and stranger. Touches nothing outside this process.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const repo = process.argv[2] ?? '.';
const db = new PGlite();

await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth; create schema storage; create schema realtime;
  create table auth.users (id uuid primary key, email text,
    raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}');
  create function auth.jwt() returns jsonb language sql stable as
    $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
  create table storage.buckets (id text primary key, name text, public boolean,
    file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
  create function storage.foldername(name text) returns text[] language sql as
    $$ select string_to_array(name, '/') $$;
  create table realtime.messages (id serial, extension text);
  create function realtime.topic() returns text language sql as $$ select '' $$;
  create function realtime.broadcast_changes(a text, b text, c text, d text, e text, f record, g record)
    returns void language plpgsql as $$ begin end $$;
`);

for (const f of readdirSync(`${repo}/supabase/migrations`).sort()) {
  try {
    await db.exec(readFileSync(`${repo}/supabase/migrations/${f}`, 'utf8'));
  } catch (e) {
    throw new Error(`${f}: ${e.message}`);
  }
}
await db.exec(`
  grant usage on schema public, auth, storage to authenticated;
  grant all on all tables in schema public to authenticated;
  grant all on all tables in schema storage to authenticated;
  grant execute on all functions in schema auth to authenticated;
  alter table storage.objects enable row level security;
`);

const O = '00000000-0000-0000-0000-00000000000a';
const V = '00000000-0000-0000-0000-00000000000b';
const V2 = '00000000-0000-0000-0000-00000000000c';
const W1 = '10000000-0000-0000-0000-000000000001';
const W2 = '10000000-0000-0000-0000-000000000002';

await db.exec(`
  insert into auth.users (id, email, raw_user_meta_data) values ('${O}', 'o@x', '{"full_name":"Owner"}');
  insert into auth.users (id, email, raw_app_meta_data) values
    ('${V}', 'v@x', '{"role":"viewer"}'), ('${V2}', 'v2@x', '{"role":"viewer"}');
`);
const seeded = await db.query(`select count(*)::int n from public.profiles`);
assert.equal(seeded.rows[0].n, 1, 'viewers must not get a profile');
const cats = await db.query(`select count(*)::int n from public.categories where user_id <> '${O}'`);
assert.equal(cats.rows[0].n, 0, 'viewers must not get seeded categories');

const cat = (await db.query(`select id from public.categories where user_id='${O}' and type='expense' limit 1`)).rows[0].id;
await db.exec(`
  insert into public.wallets (id, user_id, name, initial_balance, currency, color, icon) values
    ('${W1}', '${O}', 'Card', 1000, 'LYD', 'indigo', 'CreditCard'),
    ('${W2}', '${O}', 'Other', 0, 'LYD', 'emerald', 'Wallet');
  insert into public.viewers (id, owner_id, email, name) values ('${V}', '${O}', 'v@x', 'Friend'), ('${V2}', '${O}', 'v2@x', 'Other friend');
  insert into public.incomes (user_id, amount, currency, title, date, wallet_id, is_opening) values
    ('${O}', 999, 'LYD', 'opening', '2026-01-01', '${W1}', true),
    ('${O}', 500, 'LYD', 'Salary', '2026-01-02', '${W1}', null),
    ('${O}', 20, 'LYD', 'from Other', '2026-01-03', '${W1}', null);
  update public.incomes set transfer_id = gen_random_uuid(), category_name = 'Other wallet', notes = 'Other wallet' where title = 'from Other';
  insert into public.expenses (user_id, amount, currency, title, date, wallet_id, expense_kind, hidden_from_viewers, notes, category_id, is_refunded) values
    ('${O}', 100, 'LYD', 'Groceries', '2026-01-04', '${W1}', null, null, 'milk', '${cat}', null),
    ('${O}', 300, 'LYD', 'ATM', '2026-01-05', '${W1}', 'cash_withdrawal', null, null, null, null),
    ('${O}', 50, 'LYD', 'Secret gift', '2026-01-06', '${W1}', 'cash_spend', true, 'for X', '${cat}', null),
    ('${O}', 70, 'LYD', 'Returned', '2026-01-07', '${W1}', null, null, null, null, true),
    ('${O}', 10, 'USD', 'App store', '2026-01-08', '${W1}', null, true, null, null, null);
`);

const as = async (uid, role, fn) => {
  await db.exec(`set role authenticated`);
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify({ sub: uid, app_metadata: role ? { role } : {} }),
  ]);
  try { return await fn(); } finally { await db.exec(`reset role`); }
};
const rejects = async (p, msg) => assert.rejects(p, undefined, msg);

// Owner shares W1 with V. The retired 'partial' mode is refused; so is a
// share with a uuid that is not one of the owner's viewers.
await as(O, null, async () => {
  await rejects(db.exec(`insert into public.wallet_shares (wallet_id, viewer_id, owner_id, mode) values ('${W1}', '${V}', '${O}', 'partial')`),
    'retired partial mode accepted');
  await db.exec(`insert into public.wallet_shares (wallet_id, viewer_id, owner_id, mode) values ('${W1}', '${V}', '${O}', 'all')`);
  await rejects(db.exec(`insert into public.wallet_shares (wallet_id, viewer_id, owner_id, mode) values ('${W1}', '${O}', '${O}', 'all')`),
    'shared with a uuid that is not one of my viewers');
  const own = await db.query(`select count(*)::int n from public.expenses`);
  assert.equal(own.rows[0].n, 5, 'owner lost access to own rows');
});

// Viewer: no table access, no writes, redacted reads.
await as(V, 'viewer', async () => {
  for (const t of ['expenses', 'incomes', 'wallets', 'profiles', 'categories', 'wallet_shares']) {
    const r = await db.query(`select count(*)::int n from public.${t}`);
    assert.equal(r.rows[0].n, 0, `viewer can read ${t}`);
  }
  await rejects(db.exec(`insert into public.wallets (user_id, name, initial_balance, currency, color, icon) values ('${V}', 'mine', 0, 'LYD', 'x', 'x')`),
    'viewer created a wallet');
  await rejects(db.exec(`insert into storage.objects (bucket_id, name) values ('receipts', '${V}/a.jpg')`),
    'viewer uploaded a receipt');

  const bal = (await db.query(`select * from public.viewer_wallets()`)).rows;
  assert.equal(bal.length, 2, 'expected LYD and USD buckets');
  const lyd = bal.find((b) => b.currency === 'LYD');
  // 1000 + 500 + 20 (transfer in) - 100 - 300 (withdrawn); refunded counts 0; opening excluded.
  assert.equal(Number(lyd.on_card), 1120);
  assert.equal(Number(lyd.in_cash), 250);
  assert.equal(Number(bal.find((b) => b.currency === 'USD').on_card), -10);
  assert.equal(lyd.owner_name, 'Owner');
  assert.equal(Number(lyd.initial_balance), 1000, 'opening balance missing');

  const tx = (await db.query(`select * from public.viewer_wallet_transactions('${W1}')`)).rows;
  assert.equal(tx.length, 8);
  // Every non-transfer row is "معاملة N", oldest first; notes never leave.
  const numbered = tx.filter((t) => !t.is_transfer).sort((a, b) => a.date.localeCompare(b.date));
  assert.deepEqual(numbered.map((t) => t.title), [1, 2, 3, 4, 5, 6, 7].map((n) => `معاملة ${n}`));
  assert.ok(numbered.every((t) => t.is_masked && t.notes === null));
  assert.equal(numbered[0].date, '2026-01-01', 'numbering must be oldest first');
  assert.ok(tx.every((t) => t.category_name === null), 'category leaked to a viewer');
  assert.equal(tx.find((t) => t.is_transfer).title, 'تحويل', 'transfer title leaked');
  assert.ok(!JSON.stringify(tx).includes('Other wallet'), 'other wallet name leaked through a transfer');
  assert.equal(Number(tx.find((t) => t.date === '2026-01-07').amount), 0, 'refunded row must read 0');
  for (const secret of ['Groceries', 'milk', 'Secret', 'for X', 'Salary', 'ATM', 'Returned', 'App store', 'opening']) {
    assert.ok(!JSON.stringify(tx).includes(secret), `real title or note leaked: ${secret}`);
  }

  assert.equal((await db.query(`select * from public.viewer_wallet_transactions('${W2}')`)).rows.length, 0, 'unshared wallet leaked');
});

// Compartment scope: a cash-only share sees cash rows and the cash balance,
// a card-only share the card side; numbering counts only what is received.
await as(O, null, () => db.exec(`update public.wallet_shares set compartment = 'cash'`));
await as(V, 'viewer', async () => {
  const tx = (await db.query(`select * from public.viewer_wallet_transactions('${W1}')`)).rows;
  assert.deepEqual(tx.map((t) => t.date).sort(), ['2026-01-05', '2026-01-06'], 'cash share must see only the withdrawal and cash spend');
  assert.deepEqual(tx.map((t) => t.title).sort(), ['معاملة 1', 'معاملة 2']);
  const lyd = (await db.query(`select * from public.viewer_wallets()`)).rows.find((b) => b.currency === 'LYD');
  assert.equal(lyd.on_card, null, 'cash share leaked the card balance');
  assert.equal(lyd.initial_balance, null, 'cash share leaked the opening balance');
  assert.equal(Number(lyd.in_cash), 250);
  assert.equal(lyd.compartment, 'cash');
});
await as(O, null, () => db.exec(`update public.wallet_shares set compartment = 'card'`));
await as(V, 'viewer', async () => {
  const tx = (await db.query(`select * from public.viewer_wallet_transactions('${W1}')`)).rows;
  assert.equal(tx.length, 7, 'card share must drop only the cash spend');
  assert.ok(!tx.some((t) => t.expense_kind === 'cash_spend'));
  const lyd = (await db.query(`select * from public.viewer_wallets()`)).rows.find((b) => b.currency === 'LYD');
  assert.equal(lyd.in_cash, null, 'card share leaked the cash balance');
  assert.equal(Number(lyd.on_card), 1120);
  assert.equal(Number(lyd.initial_balance), 1000);
});
await as(O, null, async () => {
  await rejects(db.exec(`update public.wallet_shares set compartment = 'pocket'`), 'unknown compartment accepted');
  await db.exec(`update public.wallet_shares set compartment = 'all'`);
});

// Wallet type: existing wallets default to card (W1's numbers above are
// unchanged). A cash wallet is all cash, and a card/cash scope on it is moot.
await db.exec(`
  update public.wallets set is_card = false where id = '${W2}';
  insert into public.incomes (user_id, amount, currency, title, date, wallet_id) values ('${O}', 300, 'LYD', 'Gift', '2026-02-01', '${W2}');
  insert into public.expenses (user_id, amount, currency, title, date, wallet_id) values ('${O}', 50, 'LYD', 'Bread', '2026-02-02', '${W2}');
`);
await as(O, null, () => db.exec(`insert into public.wallet_shares (wallet_id, viewer_id, owner_id, mode, compartment) values ('${W2}', '${V}', '${O}', 'all', 'card')`));
// A card-only share of a cash wallet receives nothing — unticking "card"
// must never widen what a viewer was given.
await as(V, 'viewer', async () => {
  const w2 = (await db.query(`select * from public.viewer_wallets()`)).rows.find((b) => b.wallet_id === W2);
  assert.equal(w2.on_card, null, 'a cash wallet has no card balance');
  assert.equal(w2.in_cash, null, 'a card-only share of a cash wallet leaked its cash');
  assert.equal(w2.initial_balance, null, 'a card-only share of a cash wallet leaked its opening balance');
  assert.equal((await db.query(`select * from public.viewer_wallet_transactions('${W2}')`)).rows.length, 0,
    'a card-only share of a cash wallet leaked rows');
});
await as(O, null, () => db.exec(`update public.wallet_shares set compartment = 'cash' where wallet_id = '${W2}'`));
await as(V, 'viewer', async () => {
  const w2 = (await db.query(`select * from public.viewer_wallets()`)).rows.find((b) => b.wallet_id === W2);
  assert.equal(w2.on_card, null, 'a cash wallet has no card balance');
  assert.equal(Number(w2.in_cash), 250, 'a cash wallet holds its whole total as cash');
  assert.equal(Number(w2.initial_balance), 0, 'a cash wallet\'s opening balance is its cash opening');
  const tx = (await db.query(`select * from public.viewer_wallet_transactions('${W2}')`)).rows;
  assert.equal(tx.length, 2, 'a cash-only share of a cash wallet must see every row');
  const w1 = (await db.query(`select * from public.viewer_wallets()`)).rows.find((b) => b.wallet_id === W1 && b.currency === 'LYD');
  assert.equal(Number(w1.on_card), 1120, 'existing card wallet changed');
  assert.equal(Number(w1.in_cash), 250, 'existing card wallet changed');
});
await as(O, null, () => db.exec(`delete from public.wallet_shares where wallet_id = '${W2}'`));

// Income received as cash lands in W1's cash, not on its card. Untagged
// incomes (all of the above) stay on the card.
await as(O, null, () => db.exec(`
  insert into public.incomes (user_id, amount, currency, title, date, wallet_id, income_kind) values
    ('${O}', 40, 'LYD', 'Cash tip', '2026-01-09', '${W1}', 'cash')`));
await as(O, null, () => rejects(db.exec(`update public.incomes set income_kind = 'pocket' where title = 'Cash tip'`), 'unknown income kind accepted'));
await as(V, 'viewer', async () => {
  const lyd = (await db.query(`select * from public.viewer_wallets()`)).rows.find((b) => b.wallet_id === W1 && b.currency === 'LYD');
  assert.equal(Number(lyd.on_card), 1120, 'cash income landed on the card');
  assert.equal(Number(lyd.in_cash), 290, 'cash income missing from cash');
});
await as(O, null, () => db.exec(`update public.wallet_shares set compartment = 'cash' where wallet_id = '${W1}'`));
await as(V, 'viewer', async () => {
  const tx = (await db.query(`select * from public.viewer_wallet_transactions('${W1}')`)).rows;
  assert.deepEqual(tx.map((t) => t.date).sort(), ['2026-01-05', '2026-01-06', '2026-01-09'], 'cash share must see the cash income');
  assert.equal(tx.find((t) => t.date === '2026-01-09').expense_kind, 'cash');
});
await as(O, null, () => db.exec(`update public.wallet_shares set compartment = 'card' where wallet_id = '${W1}'`));
await as(V, 'viewer', async () => {
  const tx = (await db.query(`select * from public.viewer_wallet_transactions('${W1}')`)).rows;
  assert.ok(!tx.some((t) => t.date === '2026-01-09'), 'card share saw the cash income');
  assert.equal(tx.filter((t) => t.type === 'income').length, 3, 'card share lost card incomes');
});
await as(O, null, () => db.exec(`
  update public.wallet_shares set compartment = 'all' where wallet_id = '${W1}';
  delete from public.incomes where title = 'Cash tip'`));

// A purchase split across a wallet and gold: the gold part has no wallet, so
// viewers never see it, and an outside part tied to a wallet is refused.
await as(O, null, async () => {
  await db.exec(`
    insert into public.expenses (user_id, amount, currency, title, date, wallet_id, split_id, external_source) values
      ('${O}', 60, 'LYD', 'Ring part', '2026-01-10', '${W1}', '20000000-0000-0000-0000-000000000001', null),
      ('${O}', 900, 'LYD', 'Ring gold', '2026-01-10', null, '20000000-0000-0000-0000-000000000001', 'Gold')`);
  await rejects(db.exec(`insert into public.expenses (user_id, amount, currency, title, date, wallet_id, external_source) values ('${O}', 1, 'LYD', 'x', '2026-01-10', '${W1}', 'Gold')`),
    'an outside part was tied to a wallet');
  await rejects(db.exec(`insert into public.expenses (user_id, amount, currency, title, date, external_source) values ('${O}', 1, 'LYD', 'x', '2026-01-10', '  ')`),
    'a blank outside source was accepted');
});
await as(V, 'viewer', async () => {
  const lyd = (await db.query(`select * from public.viewer_wallets()`)).rows.find((b) => b.wallet_id === W1 && b.currency === 'LYD');
  assert.equal(Number(lyd.on_card), 1120 - 60, 'only the wallet part moves the wallet');
  const tx = (await db.query(`select * from public.viewer_wallet_transactions('${W1}')`)).rows;
  assert.ok(!tx.some((t) => Number(t.amount) === 900), 'the gold part reached a viewer');
});
await as(O, null, () => db.exec(`delete from public.expenses where split_id is not null`));

// Balance mode returns no rows.
await as(O, null, () => db.exec(`update public.wallet_shares set mode = 'balance'`));
await as(V, 'viewer', async () => {
  assert.equal((await db.query(`select * from public.viewer_wallet_transactions('${W1}')`)).rows.length, 0, 'balance mode leaked rows');
  assert.equal((await db.query(`select * from public.viewer_wallets()`)).rows.length, 2, 'balance mode lost the balance');
  assert.equal(Number((await db.query(`select initial_balance from public.viewer_wallets() limit 1`)).rows[0].initial_balance), 1000, 'balance mode lost the opening balance');
});

// A different viewer sees nothing.
await as(V2, 'viewer', async () => {
  assert.equal((await db.query(`select * from public.viewer_wallets()`)).rows.length, 0);
  assert.equal((await db.query(`select * from public.viewer_wallet_transactions('${W1}')`)).rows.length, 0);
});

// Replay with a partially recovered legacy expense. Preserve the ledger and
// the original principal without inventing a repayment date.
await db.exec(`insert into expenses(user_id, amount, original_amount, currency, title, date, wallet_id, is_due)
  values ('${O}',60,100,'LYD','Legacy','2026-04-01','${W1}',true)`);
const migration = readFileSync(`${repo}/supabase/migrations/20261214140000_debts.sql`, 'utf8');
await db.exec(migration);
await db.exec(migration);
const one = async sql => (await db.query(sql)).rows[0];
assert.deepEqual(await one(`select d.amount, d.legacy_repaid, e.amount as ledger from debts d
  join expenses e on e.debt_id=d.id where d.person='Legacy'`),
  {amount:'100', legacy_repaid:'40', ledger:'60'});
assert.equal((await one('select count(*) as n from debts')).n, 1);

await as(O, null, async () => {
  const incomeCat = (await one("select id from categories where type='income' limit 1")).id;
  const due = (await one(`insert into expenses(user_id,amount,currency,title,date,wallet_id,is_due,expense_kind)
    values ('${O}',80,'LYD','Pending','2026-04-01','${W1}',true,'cash_spend') returning id`)).id;
  const recover = amount => db.exec(`select recover_due('${due}',${amount},'2026-05-01','${incomeCat}','Recovery')`);
  await recover(30);
  await rejects(recover(60), 'over-recovery');
  assert.deepEqual(await one(`select amount,recovered_amount,is_due from expenses where id='${due}'`),
    {amount:'80',recovered_amount:'30',is_due:true});
  await recover(50);
  assert.equal((await one(`select is_due from expenses where id='${due}'`)).is_due,false);
  assert.equal((await one(`select sum(amount) paid from incomes where date='2026-05-01'
    and wallet_id='${W1}' and income_kind='cash' and currency='LYD'`)).paid,'80');

  for (const lending of [true,false]) {
    const [principal, repayment, direction] = lending ? ['expenses','incomes','owed_to_me'] : ['incomes','expenses','i_owe'];
    const id = (await one(`select save_debt(null,'Test',100,'${W1}',null,null,'${direction}','LYD',
      '2026-04-01','${lending ? cat : incomeCat}') id`)).id;
    const status = async () => (await one(`select status from debts where id='${id}'`)).status;
    await db.exec(`select save_debt('${id}','Test',90,'${W2}',null,null)`);
    assert.deepEqual(await one(`select amount,wallet_id from ${principal} where debt_id='${id}'`),
      {amount:'90',wallet_id:W2});
    const pay = amount => db.exec(`insert into ${repayment}(user_id,amount,currency,title,date,wallet_id,debt_id,debt_role)
      values ('${O}',${amount},'LYD','Paid','2026-05-01','${W1}','${id}','repayment')`);
    await pay(40);
    assert.equal(await status(),'open');
    await rejects(pay(60),'overpayment');
    await pay(50);
    assert.equal(await status(),'settled');
    await db.exec(`select move_to_trash('debt','${id}','Owner')`);
    await db.exec(`select restore_from_trash(id) from trash where original_id='${id}'`);
    assert.equal(await status(),'settled');
    assert.equal((await one(`select count(*) n from ${repayment} where debt_id='${id}'`)).n,2);
    await db.exec(`delete from ${repayment} where debt_id='${id}' and amount=50`);
    assert.equal(await status(),'open');
  }
});
await as(V, 'viewer', async () => {
  assert.equal((await db.query('select * from debts')).rows.length,0);
  await rejects(db.exec(`insert into debts(user_id,person,amount,direction,currency)
    values ('${O}','Other',1,'i_owe','USD')`),'foreign debt insert');
});
// Reproduce a card emptied by withdrawing its final dinar. Only cash can
// fund the transfer. The two legs must change together or neither may change.
const source = '10000000-0000-0000-0000-000000000003';
const target = '10000000-0000-0000-0000-000000000004';
const transfer = async (cash, amount, pair, toCash = true, title = 'Transfer in') => {
  const r = await db.query(`select save_wallet_transfer($1,$2,'LYD',$3,$4,$5,
    '2026-12-27T23:29','note','Transfer out',$6,$7,$8,$9,$10) as pair`, [
    source,target,amount,cash,toCash,title,cat,pair?.outgoing.transfer_id ?? null,
    pair ? new Date(pair.outgoing.updated_at).toISOString() : null,
    pair ? new Date(pair.incoming.updated_at).toISOString() : null,
  ]);
  return r.rows[0].pair;
};
await as(O, null, async () => {
  await db.exec(`
    insert into wallets(id,user_id,name,initial_balance,currency,color,icon,is_card) values
      ('${source}','${O}','Source',1,'LYD','blue','Card',true),
      ('${target}','${O}','Target',0,'LYD','blue','Card',true);
    insert into expenses(user_id,wallet_id,category_id,amount,currency,title,date,expense_kind)
      values ('${O}','${source}','${cat}',1,'LYD','ATM','2026-12-26','cash_withdrawal');
  `);
  await assert.rejects(transfer(false,1), /insufficient_compartment_balance/);
  const pair = await transfer(true,1);
  assert.equal(pair.outgoing.expense_kind,'cash_spend');
  assert.equal(pair.incoming.income_kind,'cash');
  assert.equal(pair.outgoing.transfer_id,pair.incoming.transfer_id);
  await assert.rejects(transfer(true,1), /insufficient_compartment_balance/);
  await assert.rejects(transfer(false,1,pair), /insufficient_compartment_balance/);
  await rejects(transfer(true,0.25,pair,false,'x'.repeat(151)), 'second leg failure');
  const edited = await transfer(true,0.5,pair,false);
  assert.equal(edited.outgoing.id,pair.outgoing.id);
  assert.equal(edited.incoming.id,pair.incoming.id);
  assert.equal(edited.incoming.income_kind,'card');
  assert.equal(edited.outgoing.amount,0.5);
  assert.equal(edited.incoming.amount,0.5);
  await assert.rejects(transfer(true,1,pair), /transfer_changed/);
  await db.exec(`update wallets set is_card=false where id='${source}'`);
  const cashPair = await transfer(false,0.5);
  assert.equal(cashPair.outgoing.expense_kind,'cash_spend');
});
await as(V, 'viewer', () => rejects(transfer(true,0.5), 'viewer transfer'));

// Historical movement flags are opt-in, owner-only and reversible.
await as(O, null, async () => {
  for (const table of ['expenses', 'incomes']) {
    const id = (await db.query(`insert into ${table}(user_id,amount,currency,date,title,is_historical)
      values ('${O}', 50,'LYD','2026-02-01','Imported',true) returning id`)).rows[0].id;
    const set = value => db.query(`update ${table} set is_internal_import=${value} where id='${id}' returning amount::int`);
    assert.equal((await set(true)).rows[0].amount, 50);
    await rejects(db.exec(`update ${table} set is_historical=false where id='${id}'`),'flag on ordinary row');
    assert.equal((await set(false)).rows[0].amount, 50);
  }
});

console.log('sharing.check: all assertions passed');
