-- ====================================================================
-- Migration 0038: Membership (ported from daddys-mens)
--   Plans (fee, validity, discount, birthday discount, eligibility rules, extra offer, category/product
--   restrictions), members with expiry and fee status, fee history, settings, a WhatsApp message queue,
--   and the membership details stored on bills.
-- Separate from loyalty. Safe to run multiple times.
-- ====================================================================

create sequence if not exists public.membership_seq start 1;

create table if not exists public.membership_plans (
  id              text primary key default gen_random_uuid()::text,
  name            text not null,
  fee             numeric(12,2) not null default 0 check (fee >= 0),
  validity_months integer not null default 12 check (validity_months between 1 and 120),
  discount_pct    numeric(5,2) not null default 0 check (discount_pct between 0 and 100),
  birthday_pct    numeric(5,2) not null default 0 check (birthday_pct between 0 and 100),
  description     text not null default '',
  is_active       boolean not null default true,
  sort_order      integer not null default 0,
  created_at      timestamptz not null default now()
);

alter table public.membership_plans add column if not exists eligibility text not null default 'manual';
alter table public.membership_plans drop constraint if exists membership_plans_eligibility_check;
alter table public.membership_plans add constraint membership_plans_eligibility_check check (eligibility in ('manual', 'single_bill', 'cumulative'));
alter table public.membership_plans add column if not exists threshold       numeric(12,2) not null default 0 check (threshold >= 0);
alter table public.membership_plans add column if not exists min_bill        numeric(12,2) not null default 0 check (min_bill >= 0);
alter table public.membership_plans add column if not exists offer_text      text not null default '';
alter table public.membership_plans add column if not exists offer_valid_until date;
alter table public.membership_plans add column if not exists only_categories text[] not null default '{}';
alter table public.membership_plans add column if not exists only_products   text[] not null default '{}';
alter table public.membership_plans add column if not exists offer_pct       numeric(5,2) not null default 0 check (offer_pct between 0 and 100);

-- Three starter plans (editable in the Membership screen). Only added when there are no plans yet.
insert into public.membership_plans (name, fee, validity_months, discount_pct, birthday_pct, description, sort_order)
select * from (values
  ('Silver Membership',   199::numeric,  3,  5::numeric, 10::numeric, 'Basic member benefits: member discount on every bill.', 1),
  ('Gold Membership',     499::numeric,  6, 10::numeric, 15::numeric, 'Better discounts and early access to special offers.', 2),
  ('Platinum Membership', 999::numeric, 12, 15::numeric, 20::numeric, 'Premium benefits: the best discount and first pick of new arrivals.', 3)
) as v(name, fee, validity_months, discount_pct, birthday_pct, description, sort_order)
where not exists (select 1 from public.membership_plans);

create table if not exists public.memberships (
  id         text primary key default gen_random_uuid()::text,
  member_no  text not null unique default ('CL-' || lpad(nextval('public.membership_seq')::text, 5, '0')),
  name       text not null,
  phone      text not null,
  status     text not null default 'active' check (status in ('active', 'inactive')),
  joined_at  timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index if not exists idx_memberships_phone on public.memberships (phone);

alter table public.memberships add column if not exists plan_id        text;
alter table public.memberships add column if not exists plan_name      text not null default '';
alter table public.memberships add column if not exists expires_at     date;
alter table public.memberships add column if not exists payment_status text not null default 'paid' check (payment_status in ('paid', 'pending'));
alter table public.memberships add column if not exists birthday       date;
alter table public.memberships add column if not exists fee_due_date   date;
alter table public.memberships add column if not exists source         text not null default 'manual';
alter table public.memberships drop constraint if exists memberships_source_check;
alter table public.memberships add constraint memberships_source_check check (source in ('manual', 'single_bill', 'cumulative'));

create table if not exists public.membership_payments (
  id         text primary key default gen_random_uuid()::text,
  member_id  text not null references public.memberships(id) on delete cascade,
  plan_name  text not null default '',
  amount     numeric(12,2) not null default 0,
  status     text not null default 'paid' check (status in ('paid', 'pending')),
  kind       text not null default 'join',
  created_at timestamptz not null default now(),
  paid_at    timestamptz
);
create index if not exists idx_membership_payments_member on public.membership_payments (member_id);
alter table public.membership_payments add column if not exists from_plan text not null default '';
alter table public.membership_payments add column if not exists source    text not null default 'manual';
alter table public.membership_payments add column if not exists method    text;
alter table public.membership_payments add column if not exists note      text;
alter table public.membership_payments drop constraint if exists membership_payments_kind_check;
alter table public.membership_payments add constraint membership_payments_kind_check check (kind in ('join', 'renewal', 'upgrade'));

create table if not exists public.membership_settings (
  id                text primary key default 'default',
  eligibility_basis text not null default 'net' check (eligibility_basis in ('net', 'subtotal')),
  msg_activation    boolean not null default true,
  msg_upgrade       boolean not null default true,
  msg_renewal       boolean not null default true,
  msg_expiry        boolean not null default true,
  msg_eligibility   boolean not null default true,
  msg_offers        boolean not null default true,
  reminder_days     text not null default '7,3,0',
  updated_at        timestamptz not null default now()
);
alter table public.membership_settings add column if not exists count_current_bill boolean not null default true;
alter table public.membership_settings add column if not exists fee_alerts      boolean not null default true;
alter table public.membership_settings add column if not exists fee_alert_sound boolean not null default true;
alter table public.membership_settings add column if not exists fee_due_days    integer not null default 7 check (fee_due_days between 0 and 365);
alter table public.membership_settings add column if not exists msg_fee         boolean not null default true;
insert into public.membership_settings (id) values ('default') on conflict do nothing;

-- WhatsApp messages the shop sends with one tap (the app opens the chat; there is no sending API).
create table if not exists public.membership_messages (
  id           text primary key default gen_random_uuid()::text,
  member_id    text references public.memberships(id) on delete set null,
  phone        text not null,
  name         text not null default '',
  kind         text not null,
  text         text not null,
  status       text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  reminder_key text unique,
  created_at   timestamptz not null default now(),
  sent_at      timestamptz
);
alter table public.membership_messages drop constraint if exists membership_messages_kind_check;
alter table public.membership_messages add constraint membership_messages_kind_check
  check (kind in ('activation', 'upgrade', 'renewal', 'expiry', 'eligibility', 'offer', 'fee'));
create index if not exists idx_membership_messages_status on public.membership_messages (status, created_at desc);

-- Bills: which member discount was applied, the fee charged, and what happened to the membership on that bill.
alter table public.orders add column if not exists member_no            text;
alter table public.orders add column if not exists member_plan          text;
alter table public.orders add column if not exists membership_fee      numeric not null default 0;
alter table public.orders add column if not exists member_event        text;
alter table public.orders add column if not exists member_event_no     text;
alter table public.orders add column if not exists member_offer        text;
alter table public.orders add column if not exists member_offer_amount numeric not null default 0;

-- Same access model as the other shop tables (advance orders, coupons): the app talks to them directly.
do $$
declare t text;
begin
  foreach t in array array['membership_plans', 'memberships', 'membership_payments', 'membership_settings', 'membership_messages']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "Allow all for %s" on public.%I', t, t);
    execute format('create policy "Allow all for %s" on public.%I for all using (true) with check (true)', t, t);
    execute format('grant select, insert, update, delete on public.%I to anon, authenticated', t);
  end loop;
end $$;
grant usage, select on sequence public.membership_seq to anon, authenticated;

notify pgrst, 'reload schema';
