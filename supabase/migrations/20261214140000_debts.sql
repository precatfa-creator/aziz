-- Debts become a first-class type instead of being inferred from an expense's
-- `is_due` flag. An obligation has its own direction, person, amount and due
-- date, and every real movement of money (the initial lending/borrowing and each
-- repayment) stays an ordinary ledger row linked with `debt_id`.
--
-- Why `debt_role` exists: the principal row is linked for traceability, but only
-- repayment rows reduce what is still owed. Without the role the trigger would
-- see the principal as a repayment and settle the debt the moment it was created.
--
-- Status is derived from the repayments by a trigger, so a stale client cannot
-- leave a fully repaid debt open. `written_off` is a manual escape hatch and is
-- never overwritten by the trigger.

create table if not exists public.debts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  direction text not null check (direction in ('owed_to_me', 'i_owe')),
  person text not null check (char_length(person) between 1 and 150),
  amount numeric not null check (amount > 0),
  currency text not null check (currency in ('LYD', 'USD')),
  legacy_repaid numeric not null default 0 check (legacy_repaid >= 0 and legacy_repaid <= amount),
  due_date text check (char_length(due_date) <= 30),
  status text not null default 'open' check (status in ('open', 'settled', 'written_off')),
  notes text check (char_length(notes) <= 5000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists debts_user_id_idx on public.debts (user_id);
create index if not exists debts_user_status_due_idx on public.debts (user_id, status, due_date);

alter table public.incomes
  add column if not exists debt_id uuid references public.debts(id) on delete set null,
  add column if not exists debt_role text check (debt_role in ('principal', 'repayment'));

alter table public.expenses
  add column if not exists debt_id uuid references public.debts(id) on delete set null,
  add column if not exists debt_role text check (debt_role in ('principal', 'repayment'));

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'incomes_debt_role_present_check'
      and conrelid = 'public.incomes'::regclass
  ) then
    alter table public.incomes
      add constraint incomes_debt_role_present_check
      check (debt_id is null or debt_role is not null);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'expenses_debt_role_present_check'
      and conrelid = 'public.expenses'::regclass
  ) then
    alter table public.expenses
      add constraint expenses_debt_role_present_check
      check (debt_id is null or debt_role is not null);
  end if;
end $$;

create index if not exists incomes_debt_id_idx on public.incomes (debt_id);
create index if not exists expenses_debt_id_idx on public.expenses (debt_id);

-- ============================================================================
-- Ownership and shape checks
-- ============================================================================

-- A debt link must point at a debt owned by the same user. RLS runs this select
-- as the signed-in user, so another user's debt is invisible and therefore
-- rejected rather than silently linked.
--
-- The same function enforces which side of the ledger each role belongs to:
--   owed_to_me: principal = expense (money lent),  repayment = income  (money back)
--   i_owe:      principal = income  (money borrowed), repayment = expense (money paid)
create or replace function public.check_debt_link()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_owner uuid;
  v_direction text;
  v_currency text;
begin
  if new.debt_id is null then
    new.debt_role := null;
    return new;
  end if;

  select d.user_id, d.direction, d.currency
    into v_owner, v_direction, v_currency
  from public.debts d
  where d.id = new.debt_id for update;

  if v_owner is null or v_owner <> new.user_id then
    raise exception 'debt % does not belong to this user', new.debt_id;
  end if;

  if new.currency <> v_currency then
    raise exception 'debt currency mismatch';
  end if;
  if v_direction = 'owed_to_me' then
    if (tg_table_name = 'incomes' and new.debt_role <> 'repayment')
       or (tg_table_name = 'expenses' and new.debt_role <> 'principal') then
      raise exception 'debt direction owed_to_me expects an expense principal or an income repayment';
    end if;
  else
    if (tg_table_name = 'incomes' and new.debt_role <> 'principal')
       or (tg_table_name = 'expenses' and new.debt_role <> 'repayment') then
      raise exception 'debt direction i_owe expects an income principal or an expense repayment';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists check_debt_link on public.incomes;
create trigger check_debt_link
  before insert or update of debt_id, debt_role, user_id, currency on public.incomes
  for each row execute function public.check_debt_link();

drop trigger if exists check_debt_link on public.expenses;
create trigger check_debt_link
  before insert or update of debt_id, debt_role, user_id, currency on public.expenses
  for each row execute function public.check_debt_link();

-- ============================================================================
-- Status derivation
-- ============================================================================

create or replace function public.sync_debt_status()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- Updating status fires recalc_debt_status under the debt row lock.
  if tg_op <> 'INSERT' and (tg_op = 'DELETE' or old.debt_id is distinct from new.debt_id) then
    update public.debts set status = status where id = old.debt_id;
  end if;
  if tg_op <> 'DELETE' then
    update public.debts set status = status where id = new.debt_id;
  end if;
  return null;
end;
$$;

drop trigger if exists sync_debt_status on public.incomes;
create trigger sync_debt_status
  after insert or update of debt_id, debt_role, amount or delete on public.incomes
  for each row execute function public.sync_debt_status();

drop trigger if exists sync_debt_status on public.expenses;
create trigger sync_debt_status
  after insert or update of debt_id, debt_role, amount, is_refunded or delete on public.expenses
  for each row execute function public.sync_debt_status();

-- Editing the principal itself has to re-derive the status too. This is a
-- BEFORE trigger so it can assign `new.status` without a recursive update.
create or replace function public.recalc_debt_status()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_repaid numeric;
begin
  if new.status = 'written_off' then
    return new;
  end if;

  if new.direction = 'owed_to_me' then
    select coalesce(sum(i.amount), 0) into v_repaid
    from public.incomes i
    where i.debt_id = new.id
      and i.debt_role = 'repayment'
      and i.user_id = new.user_id;
  else
    select coalesce(sum(e.amount), 0) into v_repaid
    from public.expenses e
    where e.debt_id = new.id
      and e.debt_role = 'repayment' and not coalesce(e.is_refunded, false)
      and e.user_id = new.user_id;
  end if;

  v_repaid := v_repaid + new.legacy_repaid;
  if v_repaid > new.amount then
    raise exception 'repayment exceeds debt amount';
  end if;
  new.status := case when v_repaid >= new.amount then 'settled' else 'open' end;
  return new;
end;
$$;

drop trigger if exists recalc_debt_status on public.debts;
create trigger recalc_debt_status
  before update of amount, direction, status, legacy_repaid on public.debts
  for each row execute function public.recalc_debt_status();

-- ============================================================================
-- RLS, timestamps and realtime, matching every other owned table
-- ============================================================================

alter table public.debts enable row level security;
revoke all on public.debts from anon, authenticated;
grant select, insert, update, delete on public.debts to authenticated;

drop policy if exists "select own debts" on public.debts;
drop policy if exists "insert own debts" on public.debts;
drop policy if exists "update own debts" on public.debts;
drop policy if exists "delete own debts" on public.debts;

create policy "select own debts" on public.debts
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "insert own debts" on public.debts
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "update own debts" on public.debts
  for update to authenticated using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "delete own debts" on public.debts
  for delete to authenticated using ((select auth.uid()) = user_id);

drop trigger if exists set_timestamps on public.debts;
create trigger set_timestamps
  before insert or update on public.debts
  for each row execute function public.set_timestamps();

drop trigger if exists broadcast_aziz_user_change on public.debts;
create trigger broadcast_aziz_user_change
  after insert or update or delete on public.debts
  for each row execute function public.broadcast_aziz_user_change();

-- ============================================================================
-- Trash support
-- ============================================================================

alter table public.trash drop constraint if exists trash_original_type_check;
alter table public.trash add constraint trash_original_type_check
  check (original_type in ('income', 'expense', 'future_purchase', 'savings_group', 'wallet', 'comment', 'debt'));

create or replace function public.move_to_trash(p_type text, p_id uuid, p_deleted_by text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_table text;
  v_row jsonb;
begin
  v_table := case p_type
    when 'income' then 'incomes'
    when 'expense' then 'expenses'
    when 'future_purchase' then 'future_purchases'
    when 'savings_group' then 'savings_groups'
    when 'wallet' then 'wallets'
    when 'comment' then 'comments'
    when 'debt' then 'debts'
    else null
  end;
  if v_table is null then
    raise exception 'invalid original_type: %', p_type;
  end if;

  execute format('select to_jsonb(t) from public.%I t where t.id = $1', v_table)
    into v_row using p_id;
  if v_row is null then
    raise exception 'row not found: % %', p_type, p_id;
  end if;

  if p_type = 'debt' then
    v_row := v_row || jsonb_build_object(
      'income_links', (select coalesce(jsonb_object_agg(id, debt_role), '{}') from public.incomes where debt_id = p_id),
      'expense_links', (select coalesce(jsonb_object_agg(id, debt_role), '{}') from public.expenses where debt_id = p_id));
  end if;

  insert into public.trash (user_id, deleted_by, original_id, original_type, original_data)
  values ((select auth.uid()), p_deleted_by, p_id, p_type, v_row);

  execute format('delete from public.%I where id = $1', v_table) using p_id;
end;
$$;

create or replace function public.restore_from_trash(p_trash_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_trash public.trash;
  v_table text;
begin
  select * into v_trash from public.trash where id = p_trash_id;
  if v_trash is null then
    raise exception 'trash row not found: %', p_trash_id;
  end if;

  v_table := case v_trash.original_type
    when 'income' then 'incomes'
    when 'expense' then 'expenses'
    when 'future_purchase' then 'future_purchases'
    when 'savings_group' then 'savings_groups'
    when 'wallet' then 'wallets'
    when 'comment' then 'comments'
    when 'debt' then 'debts'
    else null
  end;
  if v_table is null then
    raise exception 'invalid original_type: %', v_trash.original_type;
  end if;

  execute format('insert into public.%I select * from jsonb_populate_record(null::public.%I, $1)', v_table, v_table)
    using jsonb_build_object('count_in_total', true, 'recovered_amount', 0) || v_trash.original_data;

  if v_table = 'debts' then
    update public.incomes i set debt_id = v_trash.original_id, debt_role = link.value
      from jsonb_each_text(v_trash.original_data -> 'income_links') link
      where i.id = link.key::uuid and i.debt_id is null;
    update public.expenses e set debt_id = v_trash.original_id, debt_role = link.value
      from jsonb_each_text(v_trash.original_data -> 'expense_links') link
      where e.id = link.key::uuid and e.debt_id is null;
    update public.debts set status = status where id = v_trash.original_id;
  end if;

  delete from public.trash where id = p_trash_id;
end;
$$;

-- ============================================================================
-- Categories for the ledger rows a debt writes
-- ============================================================================

insert into public.categories (user_id, name, type, color, icon)
select p.id, 'إقراض / Lending', 'expense', 'slate', 'HandCoins'
from public.profiles p
where not exists (
  select 1 from public.categories c
  where c.user_id = p.id and c.name = 'إقراض / Lending' and c.type = 'expense'
);

insert into public.categories (user_id, name, type, color, icon)
select p.id, 'تحصيل ديون / Debt Repayment', 'income', 'teal', 'HandCoins'
from public.profiles p
where not exists (
  select 1 from public.categories c
  where c.user_id = p.id and c.name = 'تحصيل ديون / Debt Repayment' and c.type = 'income'
);

insert into public.categories (user_id, name, type, color, icon)
select p.id, 'اقتراض / Borrowing', 'income', 'amber', 'HandCoins'
from public.profiles p
where not exists (
  select 1 from public.categories c
  where c.user_id = p.id and c.name = 'اقتراض / Borrowing' and c.type = 'income'
);

insert into public.categories (user_id, name, type, color, icon)
select p.id, 'سداد ديون / Debt Payment', 'expense', 'slate', 'HandCoins'
from public.profiles p
where not exists (
  select 1 from public.categories c
  where c.user_id = p.id and c.name = 'سداد ديون / Debt Payment' and c.type = 'expense'
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(new.raw_app_meta_data ->> 'role', '') = 'viewer' then
    return new;
  end if;

  insert into public.profiles (id, name, email)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', 'مستخدم عزيز'),
    coalesce(new.email, '')
  );

  insert into public.categories (user_id, name, type, color, icon) values
    (new.id, 'راتب / Salary', 'income', 'emerald', 'Wallet'),
    (new.id, 'عمل إضافي أو مستقل / Side Hustle', 'income', 'teal', 'Coins'),
    (new.id, 'استثمارات وعوائد / Investments', 'income', 'indigo', 'TrendingUp'),
    (new.id, 'مدخرات أو هدايا / Other Savings', 'income', 'cyan', 'Gift'),
    (new.id, 'إيجار وسكن / Rent & Housing', 'expense', 'rose', 'Home'),
    (new.id, 'تموين ومواد غذائية / Groceries & Food', 'expense', 'amber', 'ShoppingBag'),
    (new.id, 'فواتير وخدمات / Bills & Utilities', 'expense', 'sky', 'Zap'),
    (new.id, 'مواصلات ووقود / Fuel & Cars', 'expense', 'orange', 'Car'),
    (new.id, 'علاج وصحة / Medical & Healthcare', 'expense', 'red', 'Heart'),
    (new.id, 'ترفيه وعائلة / Recreation & Family', 'expense', 'purple', 'Smile'),
    (new.id, 'دراسة وتدريب / Studies & Training', 'expense', 'violet', 'BookOpen'),
    (new.id, 'نفقات أخرى / Other Expenses', 'expense', 'slate', 'BadgeAlert'),
    (new.id, 'إلكترونيات وهواتف / Electronics & Phones', 'purchase', 'indigo', 'Smartphone'),
    (new.id, 'سيارات وصيانة / Vehicles & Auto', 'purchase', 'amber', 'Key'),
    (new.id, 'منزل وأثاث / Home & Furniture', 'purchase', 'emerald', 'Bed'),
    (new.id, 'سفر وتجوال / Travel & Trips', 'purchase', 'purple', 'Compass'),
    (new.id, 'أخرى / Other Purchases', 'purchase', 'slate', 'Box'),
    (new.id, 'إقراض / Lending', 'expense', 'slate', 'HandCoins'),
    (new.id, 'تحصيل ديون / Debt Repayment', 'income', 'teal', 'HandCoins'),
    (new.id, 'اقتراض / Borrowing', 'income', 'amber', 'HandCoins'),
    (new.id, 'سداد ديون / Debt Payment', 'expense', 'slate', 'HandCoins');

  return new;
end;
$$;

-- ============================================================================
-- Migrate the legacy due expenses
-- ============================================================================

-- The old recoverDue already subtracted what came back from `amount`, so the
-- current amount is the outstanding principal. The original expense row becomes
-- the linked principal row; `is_due` is cleared so the old due card does not
-- show a second copy.
do $$
declare
  r record;
  v_debt_id uuid;
begin
  for r in
    select * from public.expenses
    where debt_id is null and coalesce(is_due, false) = true
      and coalesce(is_refunded, false) = false
  loop
    if coalesce(r.amount, 0) <= 0 then
      update public.expenses set is_due = false where id = r.id;
      continue;
    end if;

    insert into public.debts (user_id, direction, person, amount, legacy_repaid, currency, due_date, status, notes)
    values (
      r.user_id,
      'owed_to_me',
      coalesce(nullif(trim(r.title), ''), 'مستحق'),
      greatest(r.original_amount, r.amount),
      greatest(r.original_amount, r.amount) - r.amount + r.recovered_amount,
      r.currency,
      null,
      'open',
      'مرحّل من مصروف مستحق: ' || r.title
    )
    returning id into v_debt_id;

    update public.expenses
    set debt_id = v_debt_id, debt_role = 'principal', is_due = false
    where id = r.id;
  end loop;

  -- A refunded due expense is already settled; it does not need a debt object.
  update public.expenses
  set is_due = false
  where debt_id is null and coalesce(is_due, false) = true
    and coalesce(is_refunded, false) = true;
end $$;

-- Commit both sides of a debt edit or creation together. RLS applies to
-- every lookup and write, including the principal's wallet and category.
create or replace function public.save_debt(
  p_id uuid, p_person text, p_amount numeric, p_wallet uuid, p_due text, p_notes text,
  p_direction text default null, p_currency text default null,
  p_date text default null, p_category uuid default null
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  d public.debts;
  ledger text;
  affected integer;
begin
  if p_id is null then
    if not exists (select from public.categories where id = p_category and user_id = auth.uid()) then
      raise exception 'invalid category';
    end if;
    insert into public.debts(user_id, person, amount, direction, currency, due_date, notes)
    values (auth.uid(), trim(p_person), p_amount, p_direction, p_currency, p_due, p_notes)
    returning * into d;
  else
    update public.debts set person = trim(p_person), amount = p_amount, due_date = p_due, notes = p_notes
      where id = p_id and user_id = auth.uid() returning * into strict d;
  end if;
  if not exists (select from public.wallets where id = p_wallet and user_id = d.user_id and currency = d.currency) then
    raise exception 'invalid debt wallet';
  end if;
  ledger := case when d.direction = 'owed_to_me' then 'expenses' else 'incomes' end;
  if p_id is null then
    execute format('insert into public.%I(user_id, amount, currency, title, date, category_id, wallet_id, notes, debt_id, debt_role)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,''principal'')', ledger)
      using d.user_id, d.amount, d.currency, d.person, p_date, p_category, p_wallet, d.notes, d.id;
  else
    execute format('update public.%I set amount = $1, wallet_id = $2
      where debt_id = $3 and debt_role = ''principal''', ledger)
      using d.amount - d.legacy_repaid, p_wallet, d.id;
    get diagnostics affected = row_count;
    if affected <> 1 then raise exception 'missing or ambiguous debt principal'; end if;
  end if;
  return d.id;
end;
$$;

create or replace function public.recover_due(p_id uuid, p_amount numeric, p_date text, p_category uuid, p_title text)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  e public.expenses;
begin
  select * into strict e from public.expenses where id = p_id and user_id = auth.uid()
    and is_due and not coalesce(is_refunded,false) and debt_id is null for update;
  if p_amount <= 0 or p_amount + e.recovered_amount > e.amount then
    raise exception 'invalid recovery amount';
  end if;
  if not exists (select from public.categories where id = p_category and user_id = e.user_id and type = 'income') then
    raise exception 'invalid recovery category';
  end if;
  insert into public.incomes(user_id,amount,currency,title,date,category_id,wallet_id,income_kind,hidden_from_viewers)
    values(e.user_id,p_amount,e.currency,left(p_title,150),p_date,p_category,e.wallet_id,
      case when e.expense_kind = 'cash_spend' then 'cash' else 'card' end,e.hidden_from_viewers);
  update public.expenses set recovered_amount = recovered_amount + p_amount,
    is_due = recovered_amount + p_amount < amount where id = e.id;
end;
$$;
revoke execute on function public.save_debt, public.recover_due from public, anon;
grant execute on function public.save_debt, public.recover_due to authenticated;
