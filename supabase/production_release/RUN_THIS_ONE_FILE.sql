-- ONE FILE TO RUN: exchange bill options (0036), refund adjustments (0037), membership (0038), loyalty (0039), UPI settings (0040), UPI channel (0041), sent-only coupons (0042).
-- Needs the earlier exchange migration (0035) already run. Safe to run more than once.


-- >>>>>>>>>> 20261117_0036_exchange_bill_options <<<<<<<<<<
-- ====================================================================
-- Migration 0036: Exchange bill options
--
-- The new bill created by an exchange can now carry the same options as a normal POS bill:
-- coupon code, manual discount (flat or %), GST and a delivery charge.
--   new bill total = new items - coupon - manual discount + GST + delivery
-- The credit from the returned items is applied against that total.
-- Replaces create_exchange() (new arguments all have defaults, so older calls still work).
-- Safe to run multiple times. Requires migration 0035.
-- ====================================================================

DROP FUNCTION IF EXISTS public.create_exchange(UUID, JSONB, JSONB, TEXT, JSONB, TEXT, JSONB, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.create_exchange(
  p_order_id UUID,
  p_return_items JSONB,
  p_new_items JSONB,
  p_pay_method TEXT DEFAULT 'cash',
  p_pay_split JSONB DEFAULT '{}'::JSONB,
  p_back_method TEXT DEFAULT 'cash',
  p_back_split JSONB DEFAULT '{}'::JSONB,
  p_reason TEXT DEFAULT '',
  p_confirmed_by TEXT DEFAULT '',
  p_delivery_charge NUMERIC DEFAULT 0,
  p_discount_amount NUMERIC DEFAULT 0,          -- coupon discount
  p_manual_discount_amount NUMERIC DEFAULT 0,
  p_manual_discount_type TEXT DEFAULT 'flat',
  p_manual_discount_value NUMERIC DEFAULT 0,
  p_coupon_code TEXT DEFAULT NULL,
  p_coupon_percentage NUMERIC DEFAULT 0,
  p_total_gst NUMERIC DEFAULT 0,
  p_gst_enabled BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_items_total NUMERIC;
  v_new_total NUMERIC;
  v_ret JSONB;
  v_sale JSONB;
  v_applied NUMERIC;
  v_pay NUMERIC;
  v_method TEXT := lower(COALESCE(NULLIF(BTRIM(p_pay_method), ''), 'cash'));
  v_payment_method TEXT;
  v_split JSONB;
  v_split_sum NUMERIC;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;
  IF p_new_items IS NULL OR jsonb_typeof(p_new_items) <> 'array' OR jsonb_array_length(p_new_items) = 0 THEN
    RAISE EXCEPTION 'Choose the new items for the exchange';
  END IF;

  SELECT COALESCE(SUM(COALESCE((e ->> 'line_total')::NUMERIC,
           ROUND(COALESCE((e ->> 'quantity')::NUMERIC, 0) * COALESCE((e ->> 'unit_price')::NUMERIC, (e ->> 'base_price')::NUMERIC, 0), 2))), 0)
    INTO v_items_total
  FROM jsonb_array_elements(p_new_items) e;
  IF v_items_total <= 0 THEN
    RAISE EXCEPTION 'The new items need a price';
  END IF;

  -- the new bill's grand total, the same way the POS adds it up
  v_new_total := GREATEST(0, ROUND(
    v_items_total
    - GREATEST(0, COALESCE(p_discount_amount, 0))
    - GREATEST(0, COALESCE(p_manual_discount_amount, 0))
    + CASE WHEN COALESCE(p_gst_enabled, FALSE) THEN GREATEST(0, COALESCE(p_total_gst, 0)) ELSE 0 END
    + GREATEST(0, COALESCE(p_delivery_charge, 0)), 2));

  -- 1. the return (credit note). Anything wrong here cancels the whole exchange.
  v_ret := public.create_order_return(p_order_id, p_return_items, 'cash', '{}'::JSONB, p_reason, p_confirmed_by, v_new_total, p_back_method, p_back_split);
  v_applied := (v_ret ->> 'credit_applied')::NUMERIC;
  v_pay := v_new_total - v_applied;

  -- 2. how the new bill is paid: credit from the returned items plus whatever the customer adds
  IF v_pay > 0.004 THEN
    IF v_method NOT IN ('cash', 'card', 'qr', 'split') THEN
      RAISE EXCEPTION 'Choose how the customer pays the difference (cash, card, GPay or split)';
    END IF;
    IF v_method = 'split' THEN
      v_split_sum := COALESCE((p_pay_split ->> 'cash')::NUMERIC, 0) + COALESCE((p_pay_split ->> 'card')::NUMERIC, 0) + COALESCE((p_pay_split ->> 'qr')::NUMERIC, 0);
      IF ABS(v_split_sum - v_pay) > 0.005 THEN
        RAISE EXCEPTION 'Split payment amounts (%) must add up to the amount to pay (%)', v_split_sum, v_pay;
      END IF;
    END IF;
  END IF;

  IF v_pay <= 0.004 THEN
    v_payment_method := 'exchange';
    v_split := jsonb_build_object('exchange', v_applied);
  ELSIF v_applied <= 0.004 THEN
    v_payment_method := v_method;
    v_split := CASE WHEN v_method = 'split' THEN COALESCE(p_pay_split, '{}'::JSONB) ELSE '{}'::JSONB END;
  ELSE
    v_payment_method := 'split';
    v_split := jsonb_build_object('exchange', v_applied) ||
      CASE WHEN v_method = 'split'
        THEN jsonb_build_object('cash', COALESCE((p_pay_split ->> 'cash')::NUMERIC, 0), 'card', COALESCE((p_pay_split ->> 'card')::NUMERIC, 0), 'qr', COALESCE((p_pay_split ->> 'qr')::NUMERIC, 0))
        ELSE jsonb_build_object(v_method, v_pay)
      END;
  END IF;

  -- 3. the new bill (checks and deducts stock; if a new item is out of stock, everything above is undone)
  v_sale := public.complete_pos_sale_with_inventory(
    p_customer_name => v_order.customer_name,
    p_phone => v_order.phone,
    p_address => v_order.address,
    p_items => p_new_items,
    p_delivery_charge => GREATEST(0, COALESCE(p_delivery_charge, 0)),
    p_discount_amount => GREATEST(0, COALESCE(p_discount_amount, 0)),
    p_manual_discount_amount => GREATEST(0, COALESCE(p_manual_discount_amount, 0)),
    p_manual_discount_type => COALESCE(NULLIF(p_manual_discount_type, ''), 'flat'),
    p_manual_discount_value => COALESCE(p_manual_discount_value, 0),
    p_coupon_code => NULLIF(BTRIM(COALESCE(p_coupon_code, '')), ''),
    p_coupon_percentage => COALESCE(p_coupon_percentage, 0),
    p_payment_method => v_payment_method,
    p_split_details => v_split,
    p_total_gst => CASE WHEN COALESCE(p_gst_enabled, FALSE) THEN GREATEST(0, COALESCE(p_total_gst, 0)) ELSE 0 END,
    p_gst_enabled => COALESCE(p_gst_enabled, FALSE),
    p_remarks => 'Exchange for bill ' || v_order.invoice_no || ' (' || (v_ret ->> 'return_no') || ')'
  );

  -- the sale function does not subtract the manual discount or add GST to the stored total; set it right
  UPDATE public.orders SET total = v_new_total WHERE id = (v_sale ->> 'order_id')::UUID;

  -- 4. link the credit note and the new bill both ways
  UPDATE public.order_returns
  SET exchange_order_id = (v_sale ->> 'order_id')::UUID,
      exchange_invoice_no = COALESCE(v_sale ->> 'invoice_no', '')
  WHERE id = (v_ret ->> 'return_id')::UUID;

  RETURN v_ret || jsonb_build_object(
    'new_order_id', v_sale ->> 'order_id',
    'new_invoice_no', v_sale ->> 'invoice_no',
    'new_total', v_new_total,
    'payment_method', v_payment_method
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_exchange(UUID, JSONB, JSONB, TEXT, JSONB, TEXT, JSONB, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, TEXT, NUMERIC, TEXT, NUMERIC, NUMERIC, BOOLEAN) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- >>>>>>>>>> 20261118_0037_return_adjustments <<<<<<<<<<
-- ====================================================================
-- Migration 0037: Refund adjustments on a plain return
-- Coupon / manual discount / delivery are deducted from the refund, GST is added.
-- Stored on the credit note so the return invoice can print them.
-- Wraps create_order_return() (migration 0035), which is left untouched.
-- Safe to run multiple times.
-- ====================================================================

ALTER TABLE public.order_returns
  ADD COLUMN IF NOT EXISTS adj_coupon_code TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS adj_coupon_discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS adj_manual_discount NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS adj_gst NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS adj_delivery NUMERIC(12,2) NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.create_order_return_adjusted(
  p_order_id UUID,
  p_items JSONB,
  p_refund_method TEXT DEFAULT 'cash',
  p_refund_split JSONB DEFAULT '{}'::JSONB,
  p_reason TEXT DEFAULT '',
  p_confirmed_by TEXT DEFAULT '',
  p_coupon_code TEXT DEFAULT NULL,
  p_coupon_discount NUMERIC DEFAULT 0,
  p_manual_discount NUMERIC DEFAULT 0,
  p_gst NUMERIC DEFAULT 0,
  p_delivery NUMERIC DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_method TEXT := lower(COALESCE(NULLIF(BTRIM(p_refund_method), ''), 'cash'));
  v_ret JSONB;
  v_id UUID;
  v_base NUMERIC;
  v_final NUMERIC;
  v_split_sum NUMERIC;
BEGIN
  IF v_method NOT IN ('cash', 'card', 'qr', 'split') THEN
    RAISE EXCEPTION 'Choose a refund method (cash, card, GPay or split)';
  END IF;

  v_ret := public.create_order_return(p_order_id, p_items, 'cash', '{}'::JSONB, p_reason, p_confirmed_by);
  v_id := (v_ret ->> 'return_id')::UUID;
  SELECT refund_total INTO v_base FROM public.order_returns WHERE id = v_id;

  v_final := GREATEST(0, ROUND(v_base - GREATEST(0, COALESCE(p_coupon_discount, 0)) - GREATEST(0, COALESCE(p_manual_discount, 0))
                               + GREATEST(0, COALESCE(p_gst, 0)) - GREATEST(0, COALESCE(p_delivery, 0)), 2));

  IF v_method = 'split' THEN
    v_split_sum := COALESCE((p_refund_split ->> 'cash')::NUMERIC, 0) + COALESCE((p_refund_split ->> 'card')::NUMERIC, 0) + COALESCE((p_refund_split ->> 'qr')::NUMERIC, 0);
    IF ABS(v_split_sum - v_final) > 0.005 THEN
      RAISE EXCEPTION 'Split refund amounts (%) must add up to the refund (%)', v_split_sum, v_final;
    END IF;
  END IF;

  UPDATE public.order_returns
  SET refund_total = v_final,
      refund_method = v_method,
      refund_split = CASE WHEN v_method = 'split' THEN COALESCE(p_refund_split, '{}'::JSONB) ELSE '{}'::JSONB END,
      adj_coupon_code = COALESCE(BTRIM(p_coupon_code), ''),
      adj_coupon_discount = GREATEST(0, COALESCE(p_coupon_discount, 0)),
      adj_manual_discount = GREATEST(0, COALESCE(p_manual_discount, 0)),
      adj_gst = GREATEST(0, COALESCE(p_gst, 0)),
      adj_delivery = GREATEST(0, COALESCE(p_delivery, 0))
  WHERE id = v_id;

  RETURN v_ret || jsonb_build_object('refund_total', v_final);
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_order_return_adjusted(UUID, JSONB, TEXT, JSONB, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, NUMERIC, NUMERIC) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- >>>>>>>>>> 20261119_0038_membership <<<<<<<<<<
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

-- >>>>>>>>>> 20261120_0039_loyalty <<<<<<<<<<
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


-- >>>>>>>>>> 20261121_0040_upi_settings <<<<<<<<<<
-- ====================================================================
-- Migration 0040: UPI payment details (ported from daddys-mens)
--   The shop's UPI ID, payee name, optional GPay number and how often the counter QR renews.
--   Stored on the single store_settings row. Leave the UPI ID empty to switch the QR off.
-- Safe to run multiple times.
-- ====================================================================

ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS upi_id         TEXT    NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS upi_name       TEXT    NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS upi_phone      TEXT    NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS upi_qr_minutes INTEGER NOT NULL DEFAULT 5;

INSERT INTO public.store_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

NOTIFY pgrst, 'reload schema';


-- >>>>>>>>>> 20261122_0041_upi_channel <<<<<<<<<<
-- ====================================================================
-- Migration 0041: How a UPI payment reached the shop (ported from daddys-mens)
--   counter_qr, whatsapp_link, guest_phone, gpay_number, other. Kept with the bill so payments from a
--   WhatsApp link, the counter QR and a guest's phone can be told apart in reports.
-- Safe to run multiple times.
-- ====================================================================

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS upi_channel TEXT;

NOTIFY pgrst, 'reload schema';


-- ====================================================================
-- 0042 coupon sent only
-- ====================================================================

-- 0042: a coupon can be limited to the mobile numbers it was sent to.
-- Safe to run more than once. Needs the coupon_sends table from 0029.
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS sent_only BOOLEAN NOT NULL DEFAULT FALSE;

NOTIFY pgrst, 'reload schema';

-- ===== 20261209_0043_billing_defaults_and_profile.sql =====
-- Settings like the reference POS: logo, tagline, billing defaults, stock alert choices and the UPI
-- WhatsApp message. NULL means "not set yet", so the app keeps its built-in value.
-- Safe to run more than once.
ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS logo_url          TEXT,
  ADD COLUMN IF NOT EXISTS business_type     TEXT,
  ADD COLUMN IF NOT EXISTS gst_default       BOOLEAN,
  ADD COLUMN IF NOT EXISTS tax_mode          TEXT,
  ADD COLUMN IF NOT EXISTS gst_rate          NUMERIC(5,2),
  ADD COLUMN IF NOT EXISTS low_stock_alarm   BOOLEAN,
  ADD COLUMN IF NOT EXISTS alarm_sound       BOOLEAN,
  ADD COLUMN IF NOT EXISTS low_stock_default INTEGER,
  ADD COLUMN IF NOT EXISTS upi_message       TEXT;

-- GST already inside the price ("inclusive" bills). Totals are unchanged; this only records the rate.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS gst_inclusive_rate NUMERIC(5,2) NOT NULL DEFAULT 0;

NOTIFY pgrst, 'reload schema';

-- ===== 20261209_0044_inventory_billing_visibility.sql =====
-- Inventory like the reference POS: a product can be hidden from the billing panel, and each size can
-- have its own low-stock alert limit (NULL = use the product's limit).
-- Safe to run more than once.
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS show_in_billing BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE public.product_variants
  ADD COLUMN IF NOT EXISTS low_stock_alert NUMERIC(12,3);

NOTIFY pgrst, 'reload schema';
