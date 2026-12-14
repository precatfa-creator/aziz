-- Hiding a wallet is a dashboard preference, not a statement that its money does
-- not exist. Before this column, `is_hidden` also removed the wallet from the
-- net-worth total, so hiding a wallet silently changed how much money the app
-- said the user had.
--
-- `count_in_total` defaults to true so every existing wallet keeps counting.
-- A wallet can then be hidden from the overview while still contributing to the
-- total, or explicitly opted out of the total as well.
alter table public.wallets
  add column if not exists count_in_total boolean not null default true;
