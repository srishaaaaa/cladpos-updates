-- ====================================================================
-- Migration 0039: Loyalty programme (ported from daddys-mens)
--   Settings (one JSON document), members, a points ledger, free gifts (rewards), bill offers,
--   vouchers (gifts a member has earned), WhatsApp messages and an audit log.
--   Points are changed only through loyalty_apply(), which locks the member and never lets the
--   balance go below zero. Separate from Membership. Safe to run multiple times.
-- ====================================================================

create table if not exists public.loyalty_settings (
  id         text primary key default 'default',
  config     jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists public.loyalty_customers (
  id          text primary key default gen_random_uuid()::text,
  code        text not null unique,
  phone       text not null unique,
  name        text not null default '',
  email       text not null default '',
  birthday    text not null default '',
  anniversary text not null default '',
  status      text not null default 'active' check (status in ('active','inactive')),
  consent     boolean not null default false,
  whatsapp    text not null default '',
  available   integer not null default 0 check (available >= 0),
  lifetime    integer not null default 0,
  redeemed    integer not null default 0,
  expired     integer not null default 0,
  note        text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.loyalty_ledger (
  id             bigserial primary key,
  customer_id    text not null references public.loyalty_customers(id) on delete cascade,
  type           text not null,
  points         integer not null,
  balance_before integer not null,
  balance_after  integer not null,
  order_id       text,
  description    text not null default '',
  actor          text not null default '',
  created_at     timestamptz not null default now()
);
create index if not exists idx_loyalty_ledger_customer on public.loyalty_ledger(customer_id, created_at desc);
create index if not exists idx_loyalty_ledger_created  on public.loyalty_ledger(created_at desc);

create table if not exists public.loyalty_rewards (
  id         text primary key default gen_random_uuid()::text,
  data       jsonb not null,
  created_at timestamptz not null default now()
);
create table if not exists public.loyalty_offers (
  id         text primary key default gen_random_uuid()::text,
  data       jsonb not null,
  created_at timestamptz not null default now()
);
create table if not exists public.loyalty_vouchers (
  id          text primary key default gen_random_uuid()::text,
  customer_id text not null references public.loyalty_customers(id) on delete cascade,
  reward_id   text,
  status      text not null default 'issued',
  data        jsonb not null,
  created_at  timestamptz not null default now()
);
create index if not exists idx_loyalty_vouchers_customer on public.loyalty_vouchers(customer_id, status);

create table if not exists public.loyalty_messages (
  id          text primary key default gen_random_uuid()::text,
  customer_id text not null references public.loyalty_customers(id) on delete cascade,
  type        text not null,
  phone       text not null,
  text        text not null,
  status      text not null default 'pending' check (status in ('pending','opened','failed')),
  error       text not null default '',
  order_id    text,
  created_at  timestamptz not null default now(),
  opened_at   timestamptz,
  opens       integer not null default 0
);
create index if not exists idx_loyalty_messages_created on public.loyalty_messages(created_at desc);

create table if not exists public.loyalty_audit (
  id          bigserial primary key,
  actor       text not null default '',
  action      text not null,
  customer_id text,
  reason      text not null default '',
  before      jsonb,
  after       jsonb,
  created_at  timestamptz not null default now()
);

-- What loyalty did on each bill (printed on receipts, shown in history)
alter table public.orders add column if not exists loyalty_customer_id text;
alter table public.orders add column if not exists loyalty_prev        integer;
alter table public.orders add column if not exists loyalty_earned      integer not null default 0;
alter table public.orders add column if not exists loyalty_used        integer not null default 0;
alter table public.orders add column if not exists loyalty_balance     integer;
alter table public.orders add column if not exists loyalty_discount    numeric not null default 0;

-- Atomic points change: locks the member, never lets the balance go below zero, writes the ledger row.
create or replace function public.loyalty_apply(
  p_customer text, p_type text, p_points integer, p_order text, p_desc text, p_actor text
) returns integer
language plpgsql
as $$
declare
  c public.loyalty_customers%rowtype;
  after_bal integer;
begin
  select * into c from public.loyalty_customers where id = p_customer for update;
  if not found then raise exception 'Customer not found'; end if;
  after_bal := c.available + p_points;
  if after_bal < 0 then raise exception 'Not enough points (% available)', c.available; end if;
  update public.loyalty_customers set
    available  = after_bal,
    lifetime   = lifetime + greatest(p_points, 0),
    redeemed   = redeemed + greatest(-p_points, 0) * (case when p_type = 'redemption' then 1 else 0 end),
    updated_at = now()
  where id = p_customer;
  insert into public.loyalty_ledger (customer_id, type, points, balance_before, balance_after, order_id, description, actor)
  values (p_customer, p_type, p_points, c.available, after_bal, p_order, coalesce(p_desc, ''), coalesce(p_actor, ''));
  return after_bal;
end;
$$;
grant execute on function public.loyalty_apply(text, text, integer, text, text, text) to anon, authenticated;

-- Same access model as the other shop tables (advance orders, membership): the app talks to them directly.
do $$
declare t text;
begin
  foreach t in array array['loyalty_settings', 'loyalty_customers', 'loyalty_ledger', 'loyalty_rewards', 'loyalty_offers', 'loyalty_vouchers', 'loyalty_messages', 'loyalty_audit']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "Allow all for %s" on public.%I', t, t);
    execute format('create policy "Allow all for %s" on public.%I for all using (true) with check (true)', t, t);
    execute format('grant select, insert, update, delete on public.%I to anon, authenticated', t);
  end loop;
end $$;
grant usage, select on sequence public.loyalty_ledger_id_seq, public.loyalty_audit_id_seq to anon, authenticated;

notify pgrst, 'reload schema';
