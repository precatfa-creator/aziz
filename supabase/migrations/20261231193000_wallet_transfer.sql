-- Save both sides of a same-currency wallet transfer in one transaction.
-- Invoker rights preserve the owner's RLS policies. Exchanges use a separate flow.
create or replace function public.save_wallet_transfer(
  p_source uuid, p_destination uuid, p_currency text, p_amount numeric,
  p_from_cash boolean, p_to_cash boolean, p_date text, p_notes text,
  p_title_out text, p_title_in text, p_category uuid,
  p_transfer uuid default null, p_out_version timestamptz default null,
  p_in_version timestamptz default null
) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  owner_id uuid := auth.uid();
  source_wallet public.wallets%rowtype;
  dest_wallet public.wallets%rowtype;
  outgoing public.expenses%rowtype;
  incoming public.incomes%rowtype;
  available numeric;
  movement uuid := coalesce(p_transfer, gen_random_uuid());
  spend_kind text;
  receive_kind text;
begin
  if owner_id is null or p_source = p_destination or p_amount is null
     or p_amount <= 0 or p_amount::text in ('Infinity','NaN')
     or p_from_cash is null or p_to_cash is null or p_date is null
     or p_date !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}(T[0-9]{2}:[0-9]{2})?$' then
    raise exception 'invalid_transfer';
  end if;

  -- Lock wallets in a consistent order before reading balances. Exclude the
  -- old pair from the calculation so an edit can reuse its own funds.
  perform id from public.wallets where user_id = owner_id and id in (p_source,p_destination)
    order by id for update;
  select * into strict source_wallet from public.wallets where id=p_source and user_id=owner_id;
  select * into strict dest_wallet from public.wallets where id=p_destination and user_id=owner_id;
  if p_currency is distinct from source_wallet.currency or p_currency is distinct from dest_wallet.currency then
    raise exception 'currency_mismatch';
  end if;

  if p_transfer is not null then
    select * into strict outgoing from public.expenses where transfer_id=p_transfer and user_id=owner_id for update;
    select * into strict incoming from public.incomes where transfer_id=p_transfer and user_id=owner_id for update;
    if outgoing.currency <> incoming.currency or outgoing.amount <> incoming.amount
       or outgoing.is_refunded or incoming.is_opening or outgoing.debt_id is not null
       or incoming.debt_id is not null or outgoing.split_id is not null
       or date_trunc('milliseconds',outgoing.updated_at) is distinct from p_out_version
       or date_trunc('milliseconds',incoming.updated_at) is distinct from p_in_version then
      raise exception 'transfer_changed';
    end if;
  elsif not exists (select 1 from public.categories where id=p_category and user_id=owner_id) then
    raise exception 'invalid_category';
  end if;

  -- Same compartment rules as walletBalance.ts. Withdrawals move between
  -- compartments and have no effect on a cash-only wallet.
  available := case when source_wallet.is_card and p_from_cash then 0 else source_wallet.initial_balance end;
  select available + coalesce(sum(amount),0) into available from public.incomes
    where user_id=owner_id and wallet_id=p_source and currency=p_currency
      and is_opening is not true and transfer_id is distinct from movement
      and (not source_wallet.is_card or (coalesce(income_kind,'card')='cash')=p_from_cash);
  select available - coalesce(sum(case
    when not source_wallet.is_card then case when expense_kind='cash_withdrawal' then 0 else amount end
    when expense_kind='cash_withdrawal' then case when p_from_cash then -amount else amount end
    when (coalesce(expense_kind,'wallet_spend')='cash_spend')=p_from_cash then amount
    else 0 end),0) into available from public.expenses
    where user_id=owner_id and wallet_id=p_source and currency=p_currency
      and is_refunded is not true and transfer_id is distinct from movement;
  if available < p_amount then raise exception 'insufficient_compartment_balance'; end if;

  spend_kind := case when p_from_cash or not source_wallet.is_card then 'cash_spend' else 'wallet_spend' end;
  receive_kind := case when p_to_cash or not dest_wallet.is_card then 'cash' else 'card' end;
  if p_transfer is null then
    insert into public.expenses(user_id,transfer_id,wallet_id,expense_kind,amount,currency,date,notes,title,category_id)
      values(owner_id,movement,p_source,spend_kind,p_amount,p_currency,p_date,p_notes,p_title_out,p_category)
      returning * into strict outgoing;
    insert into public.incomes(user_id,transfer_id,wallet_id,income_kind,amount,currency,date,notes,title,category_id)
      values(owner_id,movement,p_destination,receive_kind,p_amount,p_currency,p_date,p_notes,p_title_in,p_category)
      returning * into strict incoming;
  else
    update public.expenses set wallet_id=p_source, expense_kind=spend_kind, amount=p_amount,
      currency=p_currency, date=p_date, notes=p_notes, title=p_title_out
      where id=outgoing.id and user_id=owner_id returning * into strict outgoing;
    update public.incomes set wallet_id=p_destination, income_kind=receive_kind, amount=p_amount,
      currency=p_currency, date=p_date, notes=p_notes, title=p_title_in
      where id=incoming.id and user_id=owner_id returning * into strict incoming;
  end if;
  return jsonb_build_object('outgoing',to_jsonb(outgoing),'incoming',to_jsonb(incoming));
end;
$$;

revoke all on function public.save_wallet_transfer(uuid,uuid,text,numeric,boolean,boolean,text,text,text,text,uuid,uuid,timestamptz,timestamptz) from public, anon;
grant execute on function public.save_wallet_transfer(uuid,uuid,text,numeric,boolean,boolean,text,text,text,text,uuid,uuid,timestamptz,timestamptz) to authenticated;
notify pgrst, 'reload schema';
