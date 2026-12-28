-- CLAD Clothing: bring the MAIN database up to date with the app (one run, all or nothing).
-- Structure, functions, triggers and settings only. No orders, products, customers or other
-- data are copied from the test site.
-- Safe to run more than once: anything already there is kept as it is.
-- Run it in Supabase > SQL Editor of the main project, then press Run.

BEGIN;

-- ==================== 20261005_0026_deposit_order_stock_deduction.sql ====================
-- ====================================================================
-- Migration 0026: Deposit Order Stock Deduction & Inventory Movement Ledger
-- ====================================================================
-- Fixes bug where completing an advance/deposit order generated an invoice
-- and order, but did not validate stock, deduct product/variant inventory,
-- or create SALE entries in the inventory_movements ledger.
-- ====================================================================

CREATE OR REPLACE FUNCTION public.complete_advance_order_v2(
  p_order_id uuid,
  p_payment_method text,
  p_final_amount numeric,
  p_coupon_code text DEFAULT NULL,
  p_coupon_percentage numeric DEFAULT 0,
  p_manual_discount numeric DEFAULT 0,
  p_remarks text DEFAULT ''
)
RETURNS TABLE(order_id uuid, invoice_no text, completed_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_advance        public.advance_orders;
  v_order_id       uuid := gen_random_uuid();
  v_invoice        text;
  v_now            timestamptz := now();
  v_items          jsonb;
  v_item           jsonb;
  v_total_discount numeric := 0;

  -- Stock & movement variables matching complete_pos_sale_with_inventory
  v_product_id     bigint;
  v_variant_id     uuid;
  v_quantity       numeric;
  v_is_manual      boolean;
  v_item_type      text;
  v_product_name   text;
  v_name_ta        text;
  v_unit           text;
  v_unit_type      text;
  v_base_quantity  numeric;
  v_unit_price     numeric;
  v_line_total     numeric;
  v_image_url      text;
  v_variant_name   text;
  v_source         text;
  v_note           text;
  v_category       text;
  v_current_stock  numeric;
  v_barcode_id     uuid;
BEGIN
  -- 1. Validate payment method
  IF lower(coalesce(p_payment_method, '')) NOT IN ('cash', 'upi', 'card') THEN
    RAISE EXCEPTION 'Select a valid payment method';
  END IF;

  -- 2. Lock and fetch the advance order (idempotency & concurrency guard)
  SELECT * INTO v_advance FROM public.advance_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Advance order not found';
  END IF;
  IF v_advance.status = 'cancelled' THEN
    RAISE EXCEPTION 'A cancelled order cannot be completed';
  END IF;
  IF v_advance.status = 'completed' OR v_advance.completed_order_id IS NOT NULL OR v_advance.invoice_number IS NOT NULL THEN
    RAISE EXCEPTION 'Invoice already generated for this order';
  END IF;

  -- 3. Calculate total discount
  v_total_discount := p_manual_discount + (v_advance.remaining_balance - p_manual_discount - p_final_amount);
  IF v_total_discount < 0 THEN
    v_total_discount := 0;
  END IF;

  -- 4. Generate invoice number using the existing sequence
  v_invoice := LPAD(nextval('public.invoice_number_seq')::TEXT, 8, '0');

  -- 5. Build items JSONB - prefer products array, fall back to single product
  v_items := CASE
    WHEN jsonb_typeof(v_advance.products) = 'array' AND jsonb_array_length(v_advance.products) > 0
      THEN v_advance.products
    ELSE jsonb_build_array(
      jsonb_build_object(
        'name',        v_advance.product_name,
        'category',    v_advance.category,
        'description', v_advance.description,
        'quantity',    1,
        'base_price',  v_advance.total_amount,
        'line_total',  v_advance.total_amount,
        'unit',        'piece',
        'unit_type',   'unit',
        'source',      'advance_order'
      )
    )
  END;

  -- 6. Atomic Pre-Validation of Available Stock for All Items (Matching complete_pos_sale_with_inventory)
  FOR v_item IN SELECT value FROM jsonb_array_elements(v_items)
  LOOP
    v_product_id   := NULLIF(v_item ->> 'product_id', '')::BIGINT;
    v_variant_id   := NULLIF(v_item ->> 'variant_id', '')::UUID;
    v_quantity     := COALESCE((v_item ->> 'quantity')::NUMERIC, 0);
    v_is_manual    := COALESCE((v_item ->> 'is_manual')::BOOLEAN, FALSE);
    v_item_type    := LOWER(COALESCE(v_item ->> 'item_type', ''));
    v_product_name := COALESCE(v_item ->> 'product_name', v_item ->> 'name', 'Product');

    -- Skip services, manual items, and items without inventory ID
    IF NOT v_is_manual AND v_item_type <> 'service' AND v_quantity > 0 THEN
      IF v_variant_id IS NOT NULL THEN
        SELECT stock INTO v_current_stock FROM public.product_variants WHERE id = v_variant_id FOR UPDATE;
        IF v_current_stock IS NULL OR v_current_stock < v_quantity THEN
          RAISE EXCEPTION 'Insufficient stock for % (Available: %, Requested: %)', v_product_name, COALESCE(v_current_stock, 0), v_quantity;
        END IF;
      ELSIF v_product_id IS NOT NULL THEN
        SELECT stock_quantity INTO v_current_stock FROM public.products WHERE id = v_product_id FOR UPDATE;
        IF v_current_stock IS NULL OR v_current_stock < v_quantity THEN
          RAISE EXCEPTION 'Insufficient stock for % (Available: %, Requested: %)', v_product_name, COALESCE(v_current_stock, 0), v_quantity;
        END IF;
      END IF;
    END IF;
  END LOOP;

  -- 7. Create the final sale order, storing the discount information
  INSERT INTO public.orders (
    id, invoice_no, customer_name, phone, address, user_id,
    items, subtotal, total, status, order_mode, order_type,
    shipping, delivery_charge, discount_amount, manual_discount_amount,
    coupon_code, coupon_percentage, manual_discount_type, manual_discount_value,
    payment_mode, payment_method, created_at, updated_at
  ) VALUES (
    v_order_id, v_invoice,
    v_advance.customer_name, v_advance.phone, v_advance.address, auth.uid(),
    v_items, v_advance.total_amount, greatest(0, v_advance.total_amount - v_total_discount),
    'completed', 'offline', 'advance_order',
    0, 0, v_total_discount, p_manual_discount,
    p_coupon_code, p_coupon_percentage, 'flat', p_manual_discount,
    lower(p_payment_method), lower(p_payment_method),
    v_now, v_now
  );

  -- 8. Insert order_items, Deduct Stock & Record SALE Movements in Ledger
  FOR v_item IN SELECT value FROM jsonb_array_elements(v_items)
  LOOP
    v_product_id    := NULLIF(v_item ->> 'product_id', '')::BIGINT;
    v_variant_id    := NULLIF(v_item ->> 'variant_id', '')::UUID;
    v_quantity      := COALESCE((v_item ->> 'quantity')::NUMERIC, 1);
    v_unit_price    := COALESCE((v_item ->> 'unit_price')::NUMERIC, (v_item ->> 'base_price')::NUMERIC, 0);
    v_line_total    := COALESCE((v_item ->> 'line_total')::NUMERIC, ROUND(v_quantity * v_unit_price, 2));
    v_product_name  := COALESCE(v_item ->> 'product_name', v_item ->> 'name', 'Product');
    v_name_ta       := COALESCE(v_item ->> 'product_tamil_name', v_item ->> 'tamil_name', '');
    v_unit          := COALESCE(NULLIF(v_item ->> 'unit', ''), 'piece');
    v_unit_type     := COALESCE(NULLIF(v_item ->> 'unit_type', ''), 'unit');
    v_base_quantity := COALESCE((v_item ->> 'base_quantity')::NUMERIC, 1);
    v_is_manual     := COALESCE((v_item ->> 'is_manual')::BOOLEAN, FALSE);
    v_item_type     := LOWER(COALESCE(v_item ->> 'item_type', ''));
    v_image_url     := v_item ->> 'image_url';
    v_variant_name  := v_item ->> 'variant_name';
    v_source        := COALESCE(v_item ->> 'source', 'advance_order');
    v_note          := v_item ->> 'note';
    v_category      := COALESCE(v_item ->> 'category', v_advance.category);

    INSERT INTO public.order_items (
      order_id, product_id, variant_id, product_name, name,
      product_tamil_name, tamil_name, quantity, unit, unit_type,
      base_quantity, base_price, unit_price, line_total, image_url,
      is_manual, variant_name, source, note, category, created_at
    ) VALUES (
      v_order_id, v_product_id, v_variant_id, v_product_name, v_product_name,
      v_name_ta, v_name_ta, v_quantity, v_unit, v_unit_type,
      v_base_quantity, v_unit_price, v_unit_price, v_line_total, v_image_url,
      v_is_manual, v_variant_name, v_source, v_note, v_category, v_now
    );

    -- Deduct Stock and Insert SALE Movement (Matching complete_pos_sale_with_inventory)
    IF NOT v_is_manual AND v_item_type <> 'service' AND v_quantity > 0 THEN
      IF v_variant_id IS NOT NULL THEN
        SELECT stock INTO v_current_stock FROM public.product_variants WHERE id = v_variant_id;
        SELECT id INTO v_barcode_id FROM public.barcode_registry WHERE variant_id = v_variant_id AND is_active = TRUE LIMIT 1;

        UPDATE public.product_variants
        SET stock = GREATEST(0, stock - v_quantity), updated_at = NOW()
        WHERE id = v_variant_id;

        -- Parent aggregate update
        UPDATE public.products
        SET stock_quantity = (SELECT COALESCE(SUM(stock), 0) FROM public.product_variants WHERE product_id = v_product_id AND is_active = TRUE),
            stock = FLOOR((SELECT COALESCE(SUM(stock), 0) FROM public.product_variants WHERE product_id = v_product_id AND is_active = TRUE))::INTEGER,
            updated_at = NOW()
        WHERE id = v_product_id;

        INSERT INTO public.inventory_movements (
          product_id, variant_id, barcode_id, movement_type,
          quantity_delta, quantity_before, quantity_after,
          reference_type, reference_id, note, created_by_name, created_at
        )
        VALUES (
          v_product_id, v_variant_id, v_barcode_id, 'SALE',
          -v_quantity, v_current_stock, GREATEST(0, v_current_stock - v_quantity),
          'order', v_invoice, 'Advance Order ' || v_advance.deposit_id || ' completed (Invoice: ' || v_invoice || ')',
          COALESCE(v_advance.created_by_name, ''), v_now
        );

      ELSIF v_product_id IS NOT NULL THEN
        SELECT stock_quantity INTO v_current_stock FROM public.products WHERE id = v_product_id;
        SELECT id INTO v_barcode_id FROM public.barcode_registry WHERE product_id = v_product_id AND variant_id IS NULL AND is_active = TRUE LIMIT 1;

        UPDATE public.products
        SET stock_quantity = GREATEST(0, stock_quantity - v_quantity),
            stock = GREATEST(0, stock - FLOOR(v_quantity)::INTEGER),
            updated_at = NOW()
        WHERE id = v_product_id;

        INSERT INTO public.inventory_movements (
          product_id, variant_id, barcode_id, movement_type,
          quantity_delta, quantity_before, quantity_after,
          reference_type, reference_id, note, created_by_name, created_at
        )
        VALUES (
          v_product_id, NULL, v_barcode_id, 'SALE',
          -v_quantity, v_current_stock, GREATEST(0, v_current_stock - v_quantity),
          'order', v_invoice, 'Advance Order ' || v_advance.deposit_id || ' completed (Invoice: ' || v_invoice || ')',
          COALESCE(v_advance.created_by_name, ''), v_now
        );
      END IF;
    END IF;
  END LOOP;

  -- 9. Record the final payment received
  INSERT INTO public.advance_order_payments (
    advance_order_id, payment_type, amount, payment_method, remarks, received_by, received_at
  ) VALUES (
    p_order_id, 'remaining', p_final_amount,
    lower(p_payment_method), coalesce(p_remarks, ''), auth.uid(), v_now
  );

  -- 10. Mark advance order as completed
  UPDATE public.advance_orders SET
    status               = 'completed',
    completed_at         = v_now,
    completed_order_id   = v_order_id,
    invoice_number       = v_invoice,
    final_payment_method = lower(p_payment_method),
    remarks              = CASE WHEN trim(coalesce(p_remarks, '')) = '' THEN remarks ELSE p_remarks END,
    updated_at           = v_now
  WHERE id = p_order_id;

  -- 11. Timeline events
  INSERT INTO public.advance_order_timeline (
    advance_order_id, event_type, label, remarks, created_by, created_at
  ) VALUES
    (p_order_id, 'remaining_payment_received', 'Remaining Payment Received', coalesce(p_remarks, ''), auth.uid(), v_now),
    (p_order_id, 'invoice_generated',          'Invoice Generated',          v_invoice,               auth.uid(), v_now);

  RETURN QUERY SELECT v_order_id, v_invoice, v_now;
END;
$$;

GRANT EXECUTE ON FUNCTION public.complete_advance_order_v2(uuid, text, numeric, text, numeric, numeric, text)
  TO public, anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- ==================== 20261028_0027_optional_cost_price_low_stock_threshold.sql ====================
-- Optional cost price (purchase price) + low stock threshold.
-- "Cost price" and "purchase price" are the SAME value -> one column: purchase_price.
-- Safe to run multiple times.

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS purchase_price  NUMERIC(12,2),
  ADD COLUMN IF NOT EXISTS low_stock_alert NUMERIC(12,3);

ALTER TABLE public.product_variants
  ADD COLUMN IF NOT EXISTS purchase_price NUMERIC(12,2);

-- Make both optional (blank in the form is stored as NULL)
ALTER TABLE public.products ALTER COLUMN purchase_price  DROP NOT NULL;
ALTER TABLE public.products ALTER COLUMN purchase_price  DROP DEFAULT;
ALTER TABLE public.products ALTER COLUMN low_stock_alert DROP NOT NULL;
ALTER TABLE public.products ALTER COLUMN low_stock_alert DROP DEFAULT;

NOTIFY pgrst, 'reload schema';

-- ==================== 20261102_0028_clad_barcode_format.sql ====================
-- Keep automatically generated barcodes in the same 8-digit format as labels.

CREATE SEQUENCE IF NOT EXISTS public.barcode_item_code_seq
  START WITH 10000000
  MINVALUE 10000000
  MAXVALUE 99999999
  NO CYCLE;

CREATE OR REPLACE FUNCTION public.generate_barcode_value(p_entity_type TEXT)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_barcode_value TEXT;
BEGIN
  LOOP
    v_barcode_value := nextval('public.barcode_item_code_seq')::TEXT;

    IF NOT EXISTS (
      SELECT 1
      FROM public.barcode_registry
      WHERE UPPER(barcode_value) = v_barcode_value
    ) AND NOT EXISTS (
      SELECT 1
      FROM public.products
      WHERE UPPER(barcode) = v_barcode_value
    ) AND NOT EXISTS (
      SELECT 1
      FROM public.product_variants
      WHERE UPPER(barcode) = v_barcode_value
    ) THEN
      RETURN v_barcode_value;
    END IF;
  END LOOP;
END;
$$;

-- ==================== 20261102_0029_clad_item_code_format.sql ====================
-- Keep database-generated barcodes in the same CLAD + 7 digit format as labels.

CREATE SEQUENCE IF NOT EXISTS public.barcode_clad_seq
  START WITH 1000000
  MINVALUE 1000000
  MAXVALUE 9999999
  NO CYCLE;

WITH existing_codes AS (
  SELECT barcode_value AS barcode FROM public.barcode_registry
  UNION ALL
  SELECT barcode FROM public.products WHERE barcode IS NOT NULL
  UNION ALL
  SELECT barcode FROM public.product_variants WHERE barcode IS NOT NULL
),
latest AS (
  SELECT MAX(SUBSTRING(barcode FROM 5)::BIGINT) AS max_code
  FROM existing_codes
  WHERE barcode ~* '^CLAD[0-9]{7}$'
)
SELECT setval(
  'public.barcode_clad_seq',
  COALESCE(max_code, 1000000),
  max_code IS NOT NULL
)
FROM latest;

CREATE OR REPLACE FUNCTION public.generate_barcode_value(p_entity_type TEXT)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_barcode_value TEXT;
BEGIN
  LOOP
    v_barcode_value := 'CLAD' || nextval('public.barcode_clad_seq')::TEXT;

    IF NOT EXISTS (
      SELECT 1
      FROM public.barcode_registry
      WHERE UPPER(barcode_value) = v_barcode_value
    ) AND NOT EXISTS (
      SELECT 1
      FROM public.products
      WHERE UPPER(barcode) = v_barcode_value
    ) AND NOT EXISTS (
      SELECT 1
      FROM public.product_variants
      WHERE UPPER(barcode) = v_barcode_value
    ) THEN
      RETURN v_barcode_value;
    END IF;
  END LOOP;
END;
$$;

-- ==================== 20261111_0028_customer_birthdays.sql ====================
-- ====================================================================
-- Migration 0028: Customer birthdays + one-tap WhatsApp birthday offers
-- Safe to run multiple times.
-- ====================================================================

-- Customers whose birthday we know. Phone is stored as 91XXXXXXXXXX so one
-- person is never saved twice. The year is optional (many customers only share day + month).
CREATE TABLE IF NOT EXISTS public.customer_birthdays (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  birth_day SMALLINT NOT NULL CHECK (birth_day BETWEEN 1 AND 31),
  birth_month SMALLINT NOT NULL CHECK (birth_month BETWEEN 1 AND 12),
  birth_year SMALLINT CHECK (birth_year IS NULL OR birth_year BETWEEN 1900 AND 2100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_customer_birthdays_phone UNIQUE (phone)
);

CREATE INDEX IF NOT EXISTS idx_customer_birthdays_month_day
  ON public.customer_birthdays (birth_month, birth_day);

-- Offers the shop can attach to a birthday message ("40% off", "Free alteration", ...)
CREATE TABLE IF NOT EXISTS public.birthday_offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_birthday_offers_title UNIQUE (title)
);

-- One row (id = 1): the editable message template and the offer chosen by default
CREATE TABLE IF NOT EXISTS public.birthday_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  message_template TEXT NOT NULL DEFAULT '',
  selected_offer_id UUID REFERENCES public.birthday_offers(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.birthday_offers (title) VALUES ('10% off')
ON CONFLICT (title) DO NOTHING;

INSERT INTO public.birthday_settings (id, message_template)
VALUES (
  1,
  E'Hi {name}! 🎂 Happy Birthday!\n\nHere''s a special treat from {shop}:\n🎁 {offer}\n\nVisit us in store or call {phone}.\nFollow us on Instagram @{instagram}\n\n– {shop}'
)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.customer_birthdays ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.birthday_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.birthday_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS customer_birthdays_all ON public.customer_birthdays;
CREATE POLICY customer_birthdays_all ON public.customer_birthdays FOR ALL USING (TRUE) WITH CHECK (TRUE);

DROP POLICY IF EXISTS birthday_offers_all ON public.birthday_offers;
CREATE POLICY birthday_offers_all ON public.birthday_offers FOR ALL USING (TRUE) WITH CHECK (TRUE);

DROP POLICY IF EXISTS birthday_settings_all ON public.birthday_settings;
CREATE POLICY birthday_settings_all ON public.birthday_settings FOR ALL USING (TRUE) WITH CHECK (TRUE);

NOTIFY pgrst, 'reload schema';

-- ==================== 20261111_0029_coupon_whatsapp_sharing.sql ====================
-- ====================================================================
-- Migration 0029: Send coupons on WhatsApp (+ optional coupon image)
-- Safe to run multiple times.
-- ====================================================================

-- Optional picture shown to the customer in the WhatsApp message (public URL)
ALTER TABLE public.coupons
  ADD COLUMN IF NOT EXISTS image_url TEXT;

-- Who each coupon was sent to, so the list can show "sent to N" and mark customers already messaged
CREATE TABLE IF NOT EXISTS public.coupon_sends (
  id BIGSERIAL PRIMARY KEY,
  coupon_id BIGINT NOT NULL REFERENCES public.coupons(id) ON DELETE CASCADE,
  phone TEXT NOT NULL,
  customer_name TEXT NOT NULL DEFAULT '',
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_coupon_sends_coupon ON public.coupon_sends (coupon_id);

ALTER TABLE public.coupon_sends ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS coupon_sends_all ON public.coupon_sends;
CREATE POLICY coupon_sends_all ON public.coupon_sends FOR ALL USING (TRUE) WITH CHECK (TRUE);

NOTIFY pgrst, 'reload schema';

-- ==================== 20261112_0030_update_order_with_stock.sql ====================
-- ====================================================================
-- Migration 0030: Edit a bill from Order History (items, customer, payment)
-- Keeps stock correct: only the CHANGE in quantity is applied, and every change is
-- written to inventory_movements (SALE when more is sold, RETURN when less).
-- Safe to run multiple times.
-- ====================================================================

CREATE OR REPLACE FUNCTION public.update_order_with_stock(
  p_order_id UUID,
  p_customer_name TEXT,
  p_phone TEXT,
  p_address TEXT,
  p_items JSONB,
  p_subtotal NUMERIC,
  p_total NUMERIC,
  p_delivery_charge NUMERIC DEFAULT 0,
  p_manual_discount_amount NUMERIC DEFAULT 0,
  p_total_gst NUMERIC DEFAULT 0,
  p_payment_method TEXT DEFAULT 'cash',
  p_split_details JSONB DEFAULT '{}'::JSONB,
  p_remarks TEXT DEFAULT NULL,
  p_reference_number TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_old_items JSONB;
  v_row RECORD;
  v_item JSONB;
  v_before NUMERIC;
  v_name TEXT;
  v_qty NUMERIC;
  v_price NUMERIC;
  v_is_manual BOOLEAN;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'A bill needs at least one item';
  END IF;

  -- What the bill held before: the order_items rows, or the items JSON on very old bills
  SELECT COALESCE(jsonb_agg(to_jsonb(oi)), '[]'::JSONB) INTO v_old_items
  FROM public.order_items oi WHERE oi.order_id = p_order_id;
  IF jsonb_array_length(v_old_items) = 0 AND jsonb_typeof(v_order.items) = 'array' THEN
    v_old_items := v_order.items;
  END IF;

  -- 1. Stock: apply only the difference between the old and the new quantities
  FOR v_row IN
    WITH old_lines AS (
      SELECT NULLIF(e ->> 'product_id', '')::BIGINT AS product_id,
             NULLIF(e ->> 'variant_id', '')::UUID AS variant_id,
             SUM(COALESCE((e ->> 'quantity')::NUMERIC, 0)) AS qty
      FROM jsonb_array_elements(v_old_items) e
      WHERE NOT COALESCE((e ->> 'is_manual')::BOOLEAN, FALSE)
        AND COALESCE((e ->> 'quantity')::NUMERIC, 0) > 0
      GROUP BY 1, 2
    ),
    new_lines AS (
      SELECT NULLIF(e ->> 'product_id', '')::BIGINT AS product_id,
             NULLIF(e ->> 'variant_id', '')::UUID AS variant_id,
             SUM(COALESCE((e ->> 'quantity')::NUMERIC, 0)) AS qty,
             MAX(COALESCE(e ->> 'product_name', e ->> 'name', 'Product')) AS item_name
      FROM jsonb_array_elements(p_items) e
      WHERE NOT COALESCE((e ->> 'is_manual')::BOOLEAN, FALSE)
        AND COALESCE((e ->> 'quantity')::NUMERIC, 0) > 0
      GROUP BY 1, 2
    )
    -- FULL JOIN needs plain equality, so NULL ids are swapped for 0 / the all-zero UUID while matching
    SELECT NULLIF(COALESCE(n.pk, o.pk), 0) AS product_id,
           NULLIF(COALESCE(n.vk, o.vk), '00000000-0000-0000-0000-000000000000'::UUID) AS variant_id,
           COALESCE(n.qty, 0) - COALESCE(o.qty, 0) AS delta,
           COALESCE(n.item_name, 'Product') AS item_name
    FROM (SELECT COALESCE(product_id, 0) AS pk, COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::UUID) AS vk, qty, item_name FROM new_lines) n
    FULL OUTER JOIN (SELECT COALESCE(product_id, 0) AS pk, COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'::UUID) AS vk, qty FROM old_lines) o
      ON n.pk = o.pk AND n.vk = o.vk
  LOOP
    CONTINUE WHEN v_row.delta = 0;

    IF v_row.variant_id IS NOT NULL THEN
      SELECT stock INTO v_before FROM public.product_variants WHERE id = v_row.variant_id FOR UPDATE;
      CONTINUE WHEN v_before IS NULL; -- variant no longer exists

      IF v_row.delta > 0 AND v_before < v_row.delta THEN
        RAISE EXCEPTION 'Insufficient stock for % (Available: %, Extra needed: %)', v_row.item_name, v_before, v_row.delta;
      END IF;

      UPDATE public.product_variants
      SET stock = GREATEST(0, stock - v_row.delta), updated_at = NOW()
      WHERE id = v_row.variant_id;

      IF v_row.product_id IS NOT NULL THEN
        UPDATE public.products
        SET stock_quantity = (SELECT COALESCE(SUM(stock), 0) FROM public.product_variants WHERE product_id = v_row.product_id AND is_active = TRUE),
            stock = FLOOR((SELECT COALESCE(SUM(stock), 0) FROM public.product_variants WHERE product_id = v_row.product_id AND is_active = TRUE))::INTEGER,
            updated_at = NOW()
        WHERE id = v_row.product_id;
      END IF;
    ELSIF v_row.product_id IS NOT NULL THEN
      SELECT stock_quantity INTO v_before FROM public.products WHERE id = v_row.product_id FOR UPDATE;
      CONTINUE WHEN v_before IS NULL; -- product no longer exists

      IF v_row.delta > 0 AND v_before < v_row.delta THEN
        RAISE EXCEPTION 'Insufficient stock for % (Available: %, Extra needed: %)', v_row.item_name, v_before, v_row.delta;
      END IF;

      UPDATE public.products
      SET stock_quantity = GREATEST(0, stock_quantity - v_row.delta),
          stock = GREATEST(0, stock - CEIL(v_row.delta)::INTEGER),
          updated_at = NOW()
      WHERE id = v_row.product_id;
    ELSE
      CONTINUE;
    END IF;

    INSERT INTO public.inventory_movements (
      product_id, variant_id, barcode_id, movement_type,
      quantity_delta, quantity_before, quantity_after,
      reference_type, reference_id, note
    )
    VALUES (
      v_row.product_id, v_row.variant_id, NULL,
      CASE WHEN v_row.delta > 0 THEN 'SALE' ELSE 'RETURN' END,
      -v_row.delta, v_before, GREATEST(0, v_before - v_row.delta),
      'order', v_order.invoice_no, 'Bill edited'
    );
  END LOOP;

  -- 2. Replace the bill lines
  DELETE FROM public.order_items WHERE order_id = p_order_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_name := COALESCE(v_item ->> 'product_name', v_item ->> 'name', 'Product');
    v_qty := COALESCE((v_item ->> 'quantity')::NUMERIC, 0);
    v_price := COALESCE((v_item ->> 'unit_price')::NUMERIC, (v_item ->> 'base_price')::NUMERIC, 0);
    v_is_manual := COALESCE((v_item ->> 'is_manual')::BOOLEAN, FALSE);

    INSERT INTO public.order_items (
      order_id, product_id, variant_id, product_name, name,
      product_tamil_name, tamil_name, quantity, unit, unit_type,
      base_quantity, base_price, unit_price, line_total, image_url,
      is_manual, discount, gst_amount, gst_rate, variant_name,
      source, note, category, created_at
    )
    VALUES (
      p_order_id,
      NULLIF(v_item ->> 'product_id', '')::BIGINT,
      NULLIF(v_item ->> 'variant_id', '')::UUID,
      v_name, v_name,
      COALESCE(v_item ->> 'product_tamil_name', v_item ->> 'tamil_name', ''),
      COALESCE(v_item ->> 'product_tamil_name', v_item ->> 'tamil_name', ''),
      v_qty,
      COALESCE(v_item ->> 'unit', 'piece'),
      COALESCE(v_item ->> 'unit_type', 'unit'),
      COALESCE((v_item ->> 'base_quantity')::NUMERIC, 1),
      v_price, v_price,
      COALESCE((v_item ->> 'line_total')::NUMERIC, ROUND(v_qty * v_price, 2)),
      v_item ->> 'image_url',
      v_is_manual,
      COALESCE((v_item ->> 'discount')::NUMERIC, 0),
      COALESCE((v_item ->> 'gst_amount')::NUMERIC, 0),
      COALESCE((v_item ->> 'gst_rate')::NUMERIC, 0),
      v_item ->> 'variant_name',
      COALESCE(v_item ->> 'source', 'catalogue'),
      v_item ->> 'note',
      v_item ->> 'category',
      v_order.created_at
    );
  END LOOP;

  -- 3. Update the bill itself (invoice number, date and status stay as they were)
  UPDATE public.orders
  SET customer_name = COALESCE(NULLIF(BTRIM(p_customer_name), ''), customer_name),
      phone = COALESCE(p_phone, phone),
      address = COALESCE(p_address, address),
      items = p_items,
      subtotal = ROUND(COALESCE(p_subtotal, 0), 2),
      total = GREATEST(0, ROUND(COALESCE(p_total, 0), 2)),
      delivery_charge = COALESCE(p_delivery_charge, 0),
      manual_discount_amount = COALESCE(p_manual_discount_amount, 0),
      manual_discount_value = COALESCE(p_manual_discount_amount, 0),
      manual_discount_type = 'flat',
      total_gst = COALESCE(p_total_gst, 0),
      gst_amount = COALESCE(p_total_gst, 0),
      payment_method = COALESCE(NULLIF(BTRIM(p_payment_method), ''), payment_method),
      payment_mode = COALESCE(NULLIF(BTRIM(p_payment_method), ''), payment_mode),
      split_details = COALESCE(p_split_details, '{}'::JSONB),
      remarks = COALESCE(p_remarks, ''),
      reference_number = COALESCE(p_reference_number, ''),
      updated_at = NOW()
  WHERE id = p_order_id;

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'invoice_no', v_order.invoice_no,
    'total', GREATEST(0, ROUND(COALESCE(p_total, 0), 2))
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.update_order_with_stock(
  UUID, TEXT, TEXT, TEXT, JSONB, NUMERIC, NUMERIC, NUMERIC, NUMERIC, NUMERIC, TEXT, JSONB, TEXT, TEXT
) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- ==================== 20261113_0031_product_images_bucket.sql ====================
-- ====================================================================
-- Migration 0031: 'product-images' storage bucket (product pictures + coupon images)
-- The app uploads to this bucket but no earlier migration created it.
-- Safe to run when the bucket already exists: an existing bucket is left as it is.
-- ====================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('product-images', 'product-images', TRUE, 10485760, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS product_images_public_read ON storage.objects;
CREATE POLICY product_images_public_read ON storage.objects FOR SELECT TO public USING (bucket_id = 'product-images');

DROP POLICY IF EXISTS product_images_portal_upload ON storage.objects;
CREATE POLICY product_images_portal_upload ON storage.objects FOR INSERT TO anon, authenticated WITH CHECK (bucket_id = 'product-images');

DROP POLICY IF EXISTS product_images_portal_update ON storage.objects;
CREATE POLICY product_images_portal_update ON storage.objects FOR UPDATE TO anon, authenticated USING (bucket_id = 'product-images') WITH CHECK (bucket_id = 'product-images');

-- ==================== 20261113_0032_orders_optional_remarks.sql ====================
-- ====================================================================
-- Migration 0032: orders.remarks and orders.reference_number may be empty (NULL)
-- The POS sale function inserts NULL when the cashier leaves them blank, but migration 0011
-- made both columns NOT NULL, so on a database built from the migration files every sale failed
-- with: null value in column "remarks" violates not-null constraint.
-- Safe to run on a database where they are already nullable.
-- ====================================================================

ALTER TABLE public.orders ALTER COLUMN remarks DROP NOT NULL;
ALTER TABLE public.orders ALTER COLUMN reference_number DROP NOT NULL;

NOTIFY pgrst, 'reload schema';

-- ==================== 20261114_0033_order_returns.sql ====================
-- ====================================================================
-- Migration 0033: Returns & refunds
--   * order_returns: one row per return, with its own return number (RTN-00000001)
--   * create_order_return(): validates the quantities, works out the refund, optionally puts the
--     items back in stock, and saves the return. The original bill is never changed.
-- Refund rules:
--   - Delivery charge is NOT refunded.
--   - Each returned item is refunded at its price, minus its share of the bill discount (coupon +
--     extra discount), plus its share of the GST that was charged.
--   - Per item, the shop chooses whether it goes back into stock.
-- Safe to run multiple times.
-- ====================================================================

-- Return numbers come from a counter row (not a sequence) so a refund that fails leaves no gap
CREATE TABLE IF NOT EXISTS public.order_return_counter (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  counter BIGINT NOT NULL DEFAULT 0
);
INSERT INTO public.order_return_counter (id, counter) VALUES (1, 0) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.order_returns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  return_no TEXT NOT NULL UNIQUE,
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  invoice_no TEXT NOT NULL,
  customer_name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  items JSONB NOT NULL DEFAULT '[]'::JSONB,
  items_total NUMERIC(12,2) NOT NULL DEFAULT 0,
  discount_share NUMERIC(12,2) NOT NULL DEFAULT 0,
  gst_share NUMERIC(12,2) NOT NULL DEFAULT 0,
  refund_total NUMERIC(12,2) NOT NULL DEFAULT 0,
  delivery_charge_kept NUMERIC(12,2) NOT NULL DEFAULT 0,
  refund_method TEXT NOT NULL DEFAULT 'cash',
  refund_split JSONB NOT NULL DEFAULT '{}'::JSONB,
  reason TEXT NOT NULL DEFAULT '',
  confirmed_by TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Tables created by an earlier run of this file get the column too
ALTER TABLE public.order_returns ADD COLUMN IF NOT EXISTS confirmed_by TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_order_returns_order ON public.order_returns (order_id);
CREATE INDEX IF NOT EXISTS idx_order_returns_created ON public.order_returns (created_at DESC);

ALTER TABLE public.order_returns ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS order_returns_portal_manage ON public.order_returns;
CREATE POLICY order_returns_portal_manage ON public.order_returns FOR ALL TO anon, authenticated USING (TRUE) WITH CHECK (TRUE);

CREATE OR REPLACE FUNCTION public.create_order_return(
  p_order_id UUID,
  p_items JSONB,                       -- [{ "line_index": 0, "quantity": 1, "restock": true }, ...]
  p_refund_method TEXT DEFAULT 'cash', -- cash | card | qr | split
  p_refund_split JSONB DEFAULT '{}'::JSONB,
  p_reason TEXT DEFAULT '',
  p_confirmed_by TEXT DEFAULT ''        -- who approved the refund (the admin)
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_lines JSONB;
  v_subtotal NUMERIC := 0;
  v_discount_ratio NUMERIC := 0;
  v_gst_ratio NUMERIC := 0;
  v_pick JSONB;
  v_line JSONB;
  v_idx INTEGER;
  v_qty NUMERIC;
  v_restock BOOLEAN;
  v_ordered NUMERIC;
  v_already NUMERIC;
  v_line_total NUMERIC;
  v_base NUMERIC;
  v_disc NUMERIC;
  v_gst NUMERIC;
  v_refund NUMERIC;
  v_is_manual BOOLEAN;
  v_product_id BIGINT;
  v_variant_id UUID;
  v_before NUMERIC;
  v_restocked BOOLEAN;
  v_out JSONB := '[]'::JSONB;
  v_items_total NUMERIC := 0;
  v_disc_total NUMERIC := 0;
  v_gst_total NUMERIC := 0;
  v_refund_total NUMERIC := 0;
  v_return_no TEXT;
  v_counter BIGINT;
  v_return_id UUID;
  v_method TEXT := lower(COALESCE(NULLIF(BTRIM(p_refund_method), ''), 'cash'));
  v_split_sum NUMERIC;
  v_seen INTEGER[] := ARRAY[]::INTEGER[];
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  v_lines := v_order.items;
  IF v_lines IS NULL OR jsonb_typeof(v_lines) <> 'array' OR jsonb_array_length(v_lines) = 0 THEN
    RAISE EXCEPTION 'This bill has no items to return';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Choose at least one item to return';
  END IF;
  IF v_method NOT IN ('cash', 'card', 'qr', 'split') THEN
    RAISE EXCEPTION 'Choose a refund method (cash, card, GPay or split)';
  END IF;

  -- Bill subtotal, and each item's share of the discount and GST
  SELECT COALESCE(SUM(COALESCE((e ->> 'line_total')::NUMERIC,
           ROUND(COALESCE((e ->> 'quantity')::NUMERIC, 0) * COALESCE((e ->> 'base_price')::NUMERIC, (e ->> 'price')::NUMERIC, 0), 2))), 0)
    INTO v_subtotal
  FROM jsonb_array_elements(v_lines) e;

  IF v_subtotal > 0 THEN
    v_discount_ratio := LEAST(1, (COALESCE(v_order.discount_amount, 0) + COALESCE(v_order.manual_discount_amount, 0)) / v_subtotal);
    v_gst_ratio := COALESCE(v_order.total_gst, 0) / v_subtotal;
  END IF;

  UPDATE public.order_return_counter SET counter = counter + 1 WHERE id = 1 RETURNING counter INTO v_counter;
  v_return_no := 'RTN-' || LPAD(v_counter::TEXT, 8, '0');

  FOR v_pick IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_idx := (v_pick ->> 'line_index')::INTEGER;
    v_qty := COALESCE((v_pick ->> 'quantity')::NUMERIC, 0);
    v_restock := COALESCE((v_pick ->> 'restock')::BOOLEAN, FALSE);

    IF v_qty <= 0 THEN
      CONTINUE;
    END IF;
    IF v_idx = ANY (v_seen) THEN
      RAISE EXCEPTION 'The same item was chosen twice';
    END IF;
    v_seen := v_seen || v_idx;

    v_line := v_lines -> v_idx;
    IF v_line IS NULL THEN
      RAISE EXCEPTION 'Item % is not on this bill', v_idx + 1;
    END IF;

    v_ordered := COALESCE((v_line ->> 'quantity')::NUMERIC, 0);
    v_line_total := COALESCE((v_line ->> 'line_total')::NUMERIC,
                             ROUND(v_ordered * COALESCE((v_line ->> 'base_price')::NUMERIC, (v_line ->> 'price')::NUMERIC, 0), 2));

    SELECT COALESCE(SUM((ri ->> 'quantity')::NUMERIC), 0) INTO v_already
    FROM public.order_returns r, jsonb_array_elements(r.items) ri
    WHERE r.order_id = p_order_id AND (ri ->> 'line_index')::INTEGER = v_idx;

    IF v_ordered <= 0 OR v_qty > v_ordered - v_already THEN
      RAISE EXCEPTION 'Cannot return % of "%": only % left to return',
        v_qty, COALESCE(v_line ->> 'name', v_line ->> 'product_name', 'item'), GREATEST(0, v_ordered - v_already);
    END IF;

    v_base := ROUND(v_line_total * v_qty / v_ordered, 2);
    v_disc := ROUND(v_base * v_discount_ratio, 2);
    v_gst := ROUND(v_base * v_gst_ratio, 2);
    v_refund := v_base - v_disc + v_gst;

    v_is_manual := COALESCE((v_line ->> 'is_manual')::BOOLEAN, FALSE);
    v_product_id := NULLIF(v_line ->> 'product_id', '')::BIGINT;
    v_variant_id := NULLIF(v_line ->> 'variant_id', '')::UUID;
    v_restocked := FALSE;

    -- Put the items back in stock only when the shop chose to (manual items have no stock)
    IF v_restock AND NOT v_is_manual THEN
      IF v_variant_id IS NOT NULL THEN
        SELECT stock INTO v_before FROM public.product_variants WHERE id = v_variant_id FOR UPDATE;
        IF v_before IS NOT NULL THEN
          UPDATE public.product_variants SET stock = stock + v_qty, updated_at = NOW() WHERE id = v_variant_id;
          IF v_product_id IS NOT NULL THEN
            UPDATE public.products
            SET stock_quantity = (SELECT COALESCE(SUM(stock), 0) FROM public.product_variants WHERE product_id = v_product_id AND is_active = TRUE),
                stock = FLOOR((SELECT COALESCE(SUM(stock), 0) FROM public.product_variants WHERE product_id = v_product_id AND is_active = TRUE))::INTEGER,
                updated_at = NOW()
            WHERE id = v_product_id;
          END IF;
          v_restocked := TRUE;
        END IF;
      ELSIF v_product_id IS NOT NULL THEN
        SELECT stock_quantity INTO v_before FROM public.products WHERE id = v_product_id FOR UPDATE;
        IF v_before IS NOT NULL THEN
          UPDATE public.products
          SET stock_quantity = stock_quantity + v_qty, stock = stock + CEIL(v_qty)::INTEGER, updated_at = NOW()
          WHERE id = v_product_id;
          v_restocked := TRUE;
        END IF;
      END IF;

      IF v_restocked THEN
        INSERT INTO public.inventory_movements (
          product_id, variant_id, barcode_id, movement_type,
          quantity_delta, quantity_before, quantity_after,
          reference_type, reference_id, note
        )
        VALUES (
          v_product_id, v_variant_id, NULL, 'RETURN',
          v_qty, v_before, v_before + v_qty,
          'return', v_return_no, 'Customer return (added back to stock)'
        );
      END IF;
    END IF;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'line_index', v_idx,
      'name', COALESCE(v_line ->> 'name', v_line ->> 'product_name', 'Item'),
      'product_id', v_line ->> 'product_id',
      'variant_id', v_line ->> 'variant_id',
      'variant_name', v_line ->> 'variant_name',
      'unit', COALESCE(v_line ->> 'unit', 'piece'),
      'is_manual', v_is_manual,
      'quantity', v_qty,
      'unit_price', ROUND(v_line_total / v_ordered, 2),
      'base_total', v_base,
      'discount_share', v_disc,
      'gst_share', v_gst,
      'refund_amount', v_refund,
      'restock', v_restock,
      'restocked', v_restocked
    ));

    v_items_total := v_items_total + v_base;
    v_disc_total := v_disc_total + v_disc;
    v_gst_total := v_gst_total + v_gst;
    v_refund_total := v_refund_total + v_refund;
  END LOOP;

  IF jsonb_array_length(v_out) = 0 THEN
    RAISE EXCEPTION 'Choose at least one item to return';
  END IF;

  IF v_method = 'split' THEN
    v_split_sum := COALESCE((p_refund_split ->> 'cash')::NUMERIC, 0)
                 + COALESCE((p_refund_split ->> 'card')::NUMERIC, 0)
                 + COALESCE((p_refund_split ->> 'qr')::NUMERIC, 0);
    IF ABS(v_split_sum - v_refund_total) > 0.005 THEN
      RAISE EXCEPTION 'Split refund amounts (%) must add up to the refund (%)', v_split_sum, v_refund_total;
    END IF;
  END IF;

  INSERT INTO public.order_returns (
    return_no, order_id, invoice_no, customer_name, phone, items,
    items_total, discount_share, gst_share, refund_total, delivery_charge_kept,
    refund_method, refund_split, reason, confirmed_by
  )
  VALUES (
    v_return_no, p_order_id, v_order.invoice_no, COALESCE(v_order.customer_name, ''), COALESCE(v_order.phone, ''), v_out,
    v_items_total, v_disc_total, v_gst_total, v_refund_total, COALESCE(v_order.delivery_charge, 0),
    v_method, CASE WHEN v_method = 'split' THEN COALESCE(p_refund_split, '{}'::JSONB) ELSE '{}'::JSONB END,
    COALESCE(BTRIM(p_reason), ''), COALESCE(BTRIM(p_confirmed_by), '')
  )
  RETURNING id INTO v_return_id;

  RETURN jsonb_build_object(
    'return_id', v_return_id,
    'return_no', v_return_no,
    'refund_total', v_refund_total
  );
END;
$$;

-- an earlier version of this function had no p_confirmed_by argument
DROP FUNCTION IF EXISTS public.create_order_return(UUID, JSONB, TEXT, JSONB, TEXT);

GRANT EXECUTE ON FUNCTION public.create_order_return(UUID, JSONB, TEXT, JSONB, TEXT, TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- ==================== 20261115_0034_shop_settings.sql ====================
-- ====================================================================
-- Migration 0034: Shop Settings page
--   Extends the single-row store_settings table with the fields on the Settings page:
--   Tamil name, WhatsApp / owner numbers, city, business hours, Instagram, GSTIN, theme colour,
--   and the (hashed) admin / staff passwords that can be changed from Settings.
--   Existing columns (name, owner_name, phone, email, address, gst_enabled) are left as they are.
-- Safe to run multiple times.
-- ====================================================================

ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS name_ta TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS whatsapp TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS owner_phone TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS city TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS business_hours TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS instagram TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS gstin TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS accent_color TEXT NOT NULL DEFAULT '#D4AF37',
  -- The shop profile columns hold old seed text until the owner saves the Settings page once.
  -- The app ignores them (and keeps showing the built-in CLAD details) until this flag is TRUE.
  ADD COLUMN IF NOT EXISTS profile_saved BOOLEAN NOT NULL DEFAULT FALSE,
  -- SHA-256 of "<role>:<password>"; empty = the password from the app's environment settings is still in use
  ADD COLUMN IF NOT EXISTS admin_password_hash TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS staff_password_hash TEXT NOT NULL DEFAULT '';

-- Make sure the single settings row exists
INSERT INTO public.store_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

NOTIFY pgrst, 'reload schema';

-- ==================== 20261116_0035_order_exchange.sql ====================
-- ====================================================================
-- Migration 0035: Exchange (return items + take new items in one go)
--
-- create_exchange() does, in ONE transaction (so a half-done exchange can never be saved):
--   1. returns the chosen items from the original bill (credit note RTN-xxxxxxxx, delivery
--      charge never refunded, admin chooses per item whether it goes back into stock),
--   2. creates a NEW bill for the replacement items (own invoice number, stock deducted),
--   3. settles the difference:
--        new items cost more  -> the customer pays the difference (cash / card / GPay / split)
--        new items cost less  -> the shop pays back the difference (cash / card / GPay / split)
--        same value           -> nothing changes hands
--   The credit note and the new bill point at each other.
-- Also replaces create_order_return() with a version that understands exchanges.
-- Safe to run multiple times.
-- ====================================================================

ALTER TABLE public.order_returns
  ADD COLUMN IF NOT EXISTS exchange_order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS exchange_invoice_no TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS exchange_total NUMERIC(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS credit_applied NUMERIC(12,2) NOT NULL DEFAULT 0;

-- the earlier 6-argument version is replaced by the one below (extra arguments have defaults)
DROP FUNCTION IF EXISTS public.create_order_return(UUID, JSONB, TEXT, JSONB, TEXT, TEXT);

CREATE OR REPLACE FUNCTION public.create_order_return(
  p_order_id UUID,
  p_items JSONB,                       -- [{ "line_index": 0, "quantity": 1, "restock": true }, ...]
  p_refund_method TEXT DEFAULT 'cash', -- cash | card | qr | split
  p_refund_split JSONB DEFAULT '{}'::JSONB,
  p_reason TEXT DEFAULT '',
  p_confirmed_by TEXT DEFAULT '',      -- who approved the refund (the admin)
  p_exchange_total NUMERIC DEFAULT 0,  -- > 0 = this return is part of an exchange worth this much
  p_back_method TEXT DEFAULT 'cash',   -- exchange only: how the shop pays back any difference
  p_back_split JSONB DEFAULT '{}'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_lines JSONB;
  v_subtotal NUMERIC := 0;
  v_discount_ratio NUMERIC := 0;
  v_gst_ratio NUMERIC := 0;
  v_pick JSONB;
  v_line JSONB;
  v_idx INTEGER;
  v_qty NUMERIC;
  v_restock BOOLEAN;
  v_ordered NUMERIC;
  v_already NUMERIC;
  v_line_total NUMERIC;
  v_base NUMERIC;
  v_disc NUMERIC;
  v_gst NUMERIC;
  v_refund NUMERIC;
  v_is_manual BOOLEAN;
  v_product_id BIGINT;
  v_variant_id UUID;
  v_before NUMERIC;
  v_restocked BOOLEAN;
  v_out JSONB := '[]'::JSONB;
  v_items_total NUMERIC := 0;
  v_disc_total NUMERIC := 0;
  v_gst_total NUMERIC := 0;
  v_refund_total NUMERIC := 0;
  v_return_no TEXT;
  v_counter BIGINT;
  v_return_id UUID;
  v_method TEXT := lower(COALESCE(NULLIF(BTRIM(p_refund_method), ''), 'cash'));
  v_split_sum NUMERIC;
  v_split_json JSONB := '{}'::JSONB;
  v_seen INTEGER[] := ARRAY[]::INTEGER[];
  v_is_exchange BOOLEAN := COALESCE(p_exchange_total, 0) > 0;
  v_applied NUMERIC := 0;
  v_back NUMERIC := 0;
  v_back_method TEXT;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;

  v_lines := v_order.items;
  IF v_lines IS NULL OR jsonb_typeof(v_lines) <> 'array' OR jsonb_array_length(v_lines) = 0 THEN
    RAISE EXCEPTION 'This bill has no items to return';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Choose at least one item to return';
  END IF;
  IF NOT v_is_exchange AND v_method NOT IN ('cash', 'card', 'qr', 'split') THEN
    RAISE EXCEPTION 'Choose a refund method (cash, card, GPay or split)';
  END IF;

  -- Bill subtotal, and each item's share of the discount and GST
  SELECT COALESCE(SUM(COALESCE((e ->> 'line_total')::NUMERIC,
           ROUND(COALESCE((e ->> 'quantity')::NUMERIC, 0) * COALESCE((e ->> 'base_price')::NUMERIC, (e ->> 'price')::NUMERIC, 0), 2))), 0)
    INTO v_subtotal
  FROM jsonb_array_elements(v_lines) e;

  IF v_subtotal > 0 THEN
    v_discount_ratio := LEAST(1, (COALESCE(v_order.discount_amount, 0) + COALESCE(v_order.manual_discount_amount, 0)) / v_subtotal);
    v_gst_ratio := COALESCE(v_order.total_gst, 0) / v_subtotal;
  END IF;

  UPDATE public.order_return_counter SET counter = counter + 1 WHERE id = 1 RETURNING counter INTO v_counter;
  v_return_no := 'RTN-' || LPAD(v_counter::TEXT, 8, '0');

  FOR v_pick IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_idx := (v_pick ->> 'line_index')::INTEGER;
    v_qty := COALESCE((v_pick ->> 'quantity')::NUMERIC, 0);
    v_restock := COALESCE((v_pick ->> 'restock')::BOOLEAN, FALSE);

    IF v_qty <= 0 THEN
      CONTINUE;
    END IF;
    IF v_idx = ANY (v_seen) THEN
      RAISE EXCEPTION 'The same item was chosen twice';
    END IF;
    v_seen := v_seen || v_idx;

    v_line := v_lines -> v_idx;
    IF v_line IS NULL THEN
      RAISE EXCEPTION 'Item % is not on this bill', v_idx + 1;
    END IF;

    v_ordered := COALESCE((v_line ->> 'quantity')::NUMERIC, 0);
    v_line_total := COALESCE((v_line ->> 'line_total')::NUMERIC,
                             ROUND(v_ordered * COALESCE((v_line ->> 'base_price')::NUMERIC, (v_line ->> 'price')::NUMERIC, 0), 2));

    SELECT COALESCE(SUM((ri ->> 'quantity')::NUMERIC), 0) INTO v_already
    FROM public.order_returns r, jsonb_array_elements(r.items) ri
    WHERE r.order_id = p_order_id AND (ri ->> 'line_index')::INTEGER = v_idx;

    IF v_ordered <= 0 OR v_qty > v_ordered - v_already THEN
      RAISE EXCEPTION 'Cannot return % of "%": only % left to return',
        v_qty, COALESCE(v_line ->> 'name', v_line ->> 'product_name', 'item'), GREATEST(0, v_ordered - v_already);
    END IF;

    v_base := ROUND(v_line_total * v_qty / v_ordered, 2);
    v_disc := ROUND(v_base * v_discount_ratio, 2);
    v_gst := ROUND(v_base * v_gst_ratio, 2);
    v_refund := v_base - v_disc + v_gst;

    v_is_manual := COALESCE((v_line ->> 'is_manual')::BOOLEAN, FALSE);
    v_product_id := NULLIF(v_line ->> 'product_id', '')::BIGINT;
    v_variant_id := NULLIF(v_line ->> 'variant_id', '')::UUID;
    v_restocked := FALSE;

    -- Put the items back in stock only when the shop chose to (manual items have no stock)
    IF v_restock AND NOT v_is_manual THEN
      IF v_variant_id IS NOT NULL THEN
        SELECT stock INTO v_before FROM public.product_variants WHERE id = v_variant_id FOR UPDATE;
        IF v_before IS NOT NULL THEN
          UPDATE public.product_variants SET stock = stock + v_qty, updated_at = NOW() WHERE id = v_variant_id;
          IF v_product_id IS NOT NULL THEN
            UPDATE public.products
            SET stock_quantity = (SELECT COALESCE(SUM(stock), 0) FROM public.product_variants WHERE product_id = v_product_id AND is_active = TRUE),
                stock = FLOOR((SELECT COALESCE(SUM(stock), 0) FROM public.product_variants WHERE product_id = v_product_id AND is_active = TRUE))::INTEGER,
                updated_at = NOW()
            WHERE id = v_product_id;
          END IF;
          v_restocked := TRUE;
        END IF;
      ELSIF v_product_id IS NOT NULL THEN
        SELECT stock_quantity INTO v_before FROM public.products WHERE id = v_product_id FOR UPDATE;
        IF v_before IS NOT NULL THEN
          UPDATE public.products
          SET stock_quantity = stock_quantity + v_qty, stock = stock + CEIL(v_qty)::INTEGER, updated_at = NOW()
          WHERE id = v_product_id;
          v_restocked := TRUE;
        END IF;
      END IF;

      IF v_restocked THEN
        INSERT INTO public.inventory_movements (
          product_id, variant_id, barcode_id, movement_type,
          quantity_delta, quantity_before, quantity_after,
          reference_type, reference_id, note
        )
        VALUES (
          v_product_id, v_variant_id, NULL, 'RETURN',
          v_qty, v_before, v_before + v_qty,
          'return', v_return_no,
          CASE WHEN v_is_exchange THEN 'Exchange (returned item added back to stock)' ELSE 'Customer return (added back to stock)' END
        );
      END IF;
    END IF;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'line_index', v_idx,
      'name', COALESCE(v_line ->> 'name', v_line ->> 'product_name', 'Item'),
      'product_id', v_line ->> 'product_id',
      'variant_id', v_line ->> 'variant_id',
      'variant_name', v_line ->> 'variant_name',
      'unit', COALESCE(v_line ->> 'unit', 'piece'),
      'is_manual', v_is_manual,
      'quantity', v_qty,
      'unit_price', ROUND(v_line_total / v_ordered, 2),
      'base_total', v_base,
      'discount_share', v_disc,
      'gst_share', v_gst,
      'refund_amount', v_refund,
      'restock', v_restock,
      'restocked', v_restocked
    ));

    v_items_total := v_items_total + v_base;
    v_disc_total := v_disc_total + v_disc;
    v_gst_total := v_gst_total + v_gst;
    v_refund_total := v_refund_total + v_refund;
  END LOOP;

  IF jsonb_array_length(v_out) = 0 THEN
    RAISE EXCEPTION 'Choose at least one item to return';
  END IF;

  IF v_is_exchange THEN
    -- The returned items' value becomes credit against the new bill; only a surplus is paid back in money
    v_applied := LEAST(v_refund_total, p_exchange_total);
    v_back := v_refund_total - v_applied;
    IF v_back > 0.004 THEN
      v_back_method := lower(COALESCE(NULLIF(BTRIM(p_back_method), ''), 'cash'));
      IF v_back_method NOT IN ('cash', 'card', 'qr', 'split') THEN
        RAISE EXCEPTION 'Choose how the difference is paid back (cash, card, GPay or split)';
      END IF;
      IF v_back_method = 'split' THEN
        v_split_sum := COALESCE((p_back_split ->> 'cash')::NUMERIC, 0) + COALESCE((p_back_split ->> 'card')::NUMERIC, 0) + COALESCE((p_back_split ->> 'qr')::NUMERIC, 0);
        IF ABS(v_split_sum - v_back) > 0.005 THEN
          RAISE EXCEPTION 'Split amounts (%) must add up to the amount paid back (%)', v_split_sum, v_back;
        END IF;
        v_split_json := jsonb_build_object('exchange', v_applied,
          'cash', COALESCE((p_back_split ->> 'cash')::NUMERIC, 0), 'card', COALESCE((p_back_split ->> 'card')::NUMERIC, 0), 'qr', COALESCE((p_back_split ->> 'qr')::NUMERIC, 0));
      ELSE
        v_split_json := jsonb_build_object('exchange', v_applied, v_back_method, v_back);
      END IF;
      v_method := 'split';
    ELSE
      v_method := 'exchange';
      v_split_json := jsonb_build_object('exchange', v_applied);
    END IF;
  ELSIF v_method = 'split' THEN
    v_split_sum := COALESCE((p_refund_split ->> 'cash')::NUMERIC, 0)
                 + COALESCE((p_refund_split ->> 'card')::NUMERIC, 0)
                 + COALESCE((p_refund_split ->> 'qr')::NUMERIC, 0);
    IF ABS(v_split_sum - v_refund_total) > 0.005 THEN
      RAISE EXCEPTION 'Split refund amounts (%) must add up to the refund (%)', v_split_sum, v_refund_total;
    END IF;
    v_split_json := COALESCE(p_refund_split, '{}'::JSONB);
  END IF;

  INSERT INTO public.order_returns (
    return_no, order_id, invoice_no, customer_name, phone, items,
    items_total, discount_share, gst_share, refund_total, delivery_charge_kept,
    refund_method, refund_split, reason, confirmed_by, exchange_total, credit_applied
  )
  VALUES (
    v_return_no, p_order_id, v_order.invoice_no, COALESCE(v_order.customer_name, ''), COALESCE(v_order.phone, ''), v_out,
    v_items_total, v_disc_total, v_gst_total, v_refund_total, COALESCE(v_order.delivery_charge, 0),
    v_method, v_split_json,
    COALESCE(BTRIM(p_reason), ''), COALESCE(BTRIM(p_confirmed_by), ''),
    CASE WHEN v_is_exchange THEN p_exchange_total ELSE 0 END, v_applied
  )
  RETURNING id INTO v_return_id;

  RETURN jsonb_build_object(
    'return_id', v_return_id,
    'return_no', v_return_no,
    'refund_total', v_refund_total,
    'credit_applied', v_applied,
    'pay', GREATEST(0, COALESCE(p_exchange_total, 0) - v_applied),
    'back', v_back
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_order_return(UUID, JSONB, TEXT, JSONB, TEXT, TEXT, NUMERIC, TEXT, JSONB) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_exchange(
  p_order_id UUID,
  p_return_items JSONB,                -- [{ "line_index": 0, "quantity": 1, "restock": true }, ...]
  p_new_items JSONB,                   -- the replacement items, in the same shape the POS sends to a sale
  p_pay_method TEXT DEFAULT 'cash',    -- how the customer pays any extra (cash | card | qr | split)
  p_pay_split JSONB DEFAULT '{}'::JSONB,
  p_back_method TEXT DEFAULT 'cash',   -- how the shop pays back any difference
  p_back_split JSONB DEFAULT '{}'::JSONB,
  p_reason TEXT DEFAULT '',
  p_confirmed_by TEXT DEFAULT ''
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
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
    INTO v_new_total
  FROM jsonb_array_elements(p_new_items) e;
  IF v_new_total <= 0 THEN
    RAISE EXCEPTION 'The new items need a price';
  END IF;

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
    p_payment_method => v_payment_method,
    p_split_details => v_split,
    p_remarks => 'Exchange for bill ' || v_order.invoice_no || ' (' || (v_ret ->> 'return_no') || ')'
  );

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

GRANT EXECUTE ON FUNCTION public.create_exchange(UUID, JSONB, JSONB, TEXT, JSONB, TEXT, JSONB, TEXT, TEXT) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';

-- ==================== 20261117_0036_exchange_bill_options.sql ====================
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

-- ==================== 20261118_0037_return_adjustments.sql ====================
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

-- ==================== 20261119_0038_membership.sql ====================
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

-- ==================== 20261120_0039_loyalty.sql ====================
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

-- ==================== 20261121_0040_upi_settings.sql ====================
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

-- ==================== 20261122_0041_upi_channel.sql ====================
-- ====================================================================
-- Migration 0041: How a UPI payment reached the shop (ported from daddys-mens)
--   counter_qr, whatsapp_link, guest_phone, gpay_number, other. Kept with the bill so payments from a
--   WhatsApp link, the counter QR and a guest's phone can be told apart in reports.
-- Safe to run multiple times.
-- ====================================================================

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS upi_channel TEXT;

NOTIFY pgrst, 'reload schema';

-- ==================== 20261208_0042_coupon_sent_only.sql ====================
-- 0042: a coupon can be limited to the mobile numbers it was sent to.
-- Safe to run more than once. Needs the coupon_sends table from 0029.
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS sent_only BOOLEAN NOT NULL DEFAULT FALSE;

NOTIFY pgrst, 'reload schema';

-- ==================== 20261209_0043_billing_defaults_and_profile.sql ====================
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

-- ==================== 20261209_0044_inventory_billing_visibility.sql ====================
-- Inventory like the reference POS: a product can be hidden from the billing panel, and each size can
-- have its own low-stock alert limit (NULL = use the product's limit).
-- Safe to run more than once.
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS show_in_billing BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE public.product_variants
  ADD COLUMN IF NOT EXISTS low_stock_alert NUMERIC(12,3);

NOTIFY pgrst, 'reload schema';

-- ==================== 20261222_0045_year_document_numbers.sql ====================
-- Migration 0045: year-based document numbers
--   Bills:          INV-2026-00001, INV-2026-00002 … (restarts at 00001 each year)
--   Advance orders: DEP-2026-00001, DEP-2026-00002 …
-- New numbers come from one counter table. Existing bills and advance orders are renumbered
-- in date order, and every place that stores the old number is updated. The old number is kept
-- (legacy_invoice_no / legacy_deposit_id) so invoice links already sent on WhatsApp still open.
-- Safe to run more than once.

-- ------------------------------------------------------------------ counter
CREATE TABLE IF NOT EXISTS public.document_number_counter (
  kind TEXT NOT NULL,          -- 'INV' or 'DEP'
  yr   INTEGER NOT NULL,
  last INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, yr)
);

CREATE OR REPLACE FUNCTION public.next_document_no(p_kind TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_kind TEXT := upper(p_kind);
  v_year INTEGER := extract(year FROM now() AT TIME ZONE 'Asia/Kolkata')::INTEGER;
  v_n    INTEGER;
BEGIN
  INSERT INTO public.document_number_counter (kind, yr, last)
  VALUES (v_kind, v_year, 1)
  ON CONFLICT (kind, yr) DO UPDATE SET last = public.document_number_counter.last + 1
  RETURNING last INTO v_n;
  RETURN v_kind || '-' || v_year || '-' || lpad(v_n::TEXT, 5, '0');
END;
$$;

-- Every bill RPC already calls this, so new bills get INV-YYYY-NNNNN.
CREATE OR REPLACE FUNCTION public.get_next_invoice_no()
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
VOLATILE
AS $$
  SELECT public.next_document_no('INV');
$$;

-- ------------------------------------------------------------------ keep the old numbers
ALTER TABLE public.orders         ADD COLUMN IF NOT EXISTS legacy_invoice_no TEXT;
ALTER TABLE public.advance_orders ADD COLUMN IF NOT EXISTS legacy_deposit_id TEXT;
CREATE INDEX IF NOT EXISTS idx_orders_legacy_invoice_no ON public.orders (legacy_invoice_no);

-- ------------------------------------------------------------------ renumber existing bills
CREATE TEMP TABLE inv_map ON COMMIT DROP AS
WITH todo AS (
  SELECT id, invoice_no, created_at,
         extract(year FROM created_at AT TIME ZONE 'Asia/Kolkata')::INTEGER AS yr
  FROM public.orders
  WHERE invoice_no !~ '^INV-[0-9]{4}-[0-9]{5}$'
),
base AS (
  SELECT extract(year FROM created_at AT TIME ZONE 'Asia/Kolkata')::INTEGER AS yr,
         max(substring(invoice_no FROM 10)::INTEGER) AS top
  FROM public.orders
  WHERE invoice_no ~ '^INV-[0-9]{4}-[0-9]{5}$'
  GROUP BY 1
)
SELECT t.id, t.invoice_no AS old_no,
       'INV-' || t.yr || '-' || lpad((coalesce(b.top, 0) + row_number() OVER (PARTITION BY t.yr ORDER BY t.created_at, t.invoice_no))::TEXT, 5, '0') AS new_no
FROM todo t LEFT JOIN base b ON b.yr = t.yr;

UPDATE public.orders o
   SET legacy_invoice_no = coalesce(o.legacy_invoice_no, m.old_no),
       invoice_no = m.new_no
  FROM inv_map m
 WHERE o.id = m.id;

-- places that store the bill number as text
UPDATE public.order_returns r SET invoice_no = m.new_no FROM inv_map m WHERE r.invoice_no = m.old_no;
UPDATE public.order_returns r SET exchange_invoice_no = m.new_no FROM inv_map m WHERE r.exchange_invoice_no = m.old_no;
UPDATE public.advance_orders a SET invoice_number = m.new_no FROM inv_map m WHERE a.invoice_number = m.old_no;
UPDATE public.inventory_movements v SET reference_id = m.new_no FROM inv_map m WHERE v.reference_id = m.old_no;
UPDATE public.loyalty_ledger l SET order_id = m.new_no FROM inv_map m WHERE l.order_id = m.old_no;
UPDATE public.loyalty_vouchers v SET data = jsonb_set(v.data, '{invoiceNo}', to_jsonb(m.new_no))
  FROM inv_map m WHERE v.data ->> 'invoiceNo' = m.old_no;

-- ------------------------------------------------------------------ renumber existing advance orders
CREATE TEMP TABLE dep_map ON COMMIT DROP AS
WITH todo AS (
  SELECT id, deposit_id, created_at,
         extract(year FROM created_at AT TIME ZONE 'Asia/Kolkata')::INTEGER AS yr
  FROM public.advance_orders
  WHERE deposit_id !~ '^DEP-[0-9]{4}-[0-9]{5}$'
),
base AS (
  SELECT extract(year FROM created_at AT TIME ZONE 'Asia/Kolkata')::INTEGER AS yr,
         max(substring(deposit_id FROM 10)::INTEGER) AS top
  FROM public.advance_orders
  WHERE deposit_id ~ '^DEP-[0-9]{4}-[0-9]{5}$'
  GROUP BY 1
)
SELECT t.id, t.deposit_id AS old_no,
       'DEP-' || t.yr || '-' || lpad((coalesce(b.top, 0) + row_number() OVER (PARTITION BY t.yr ORDER BY t.created_at, t.deposit_id))::TEXT, 5, '0') AS new_no
FROM todo t LEFT JOIN base b ON b.yr = t.yr;

UPDATE public.advance_orders a
   SET legacy_deposit_id = coalesce(a.legacy_deposit_id, m.old_no),
       deposit_id = m.new_no
  FROM dep_map m
 WHERE a.id = m.id;

UPDATE public.inventory_movements v SET reference_id = m.new_no FROM dep_map m WHERE v.reference_id = m.old_no;
UPDATE public.inventory_movements v SET note = replace(v.note, m.old_no, m.new_no) FROM dep_map m WHERE v.note LIKE '%' || m.old_no || '%';
UPDATE public.inventory_movements v SET note = replace(v.note, m.old_no, m.new_no) FROM inv_map m WHERE v.note LIKE '%' || m.old_no || '%';

-- ------------------------------------------------------------------ counters continue after the renumbered rows
INSERT INTO public.document_number_counter (kind, yr, last)
SELECT 'INV', substring(invoice_no FROM 5 FOR 4)::INTEGER, max(substring(invoice_no FROM 10)::INTEGER)
  FROM public.orders WHERE invoice_no ~ '^INV-[0-9]{4}-[0-9]{5}$' GROUP BY 2
ON CONFLICT (kind, yr) DO UPDATE SET last = greatest(public.document_number_counter.last, excluded.last);

INSERT INTO public.document_number_counter (kind, yr, last)
SELECT 'DEP', substring(deposit_id FROM 5 FOR 4)::INTEGER, max(substring(deposit_id FROM 10)::INTEGER)
  FROM public.advance_orders WHERE deposit_id ~ '^DEP-[0-9]{4}-[0-9]{5}$' GROUP BY 2
ON CONFLICT (kind, yr) DO UPDATE SET last = greatest(public.document_number_counter.last, excluded.last);

-- ------------------------------------------------------------------ new advance orders get DEP-YYYY-NNNNN
-- The create-advance-order RPC still builds its own number; this trigger replaces it on insert.
CREATE OR REPLACE FUNCTION public.advance_orders_year_number()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.deposit_id IS NULL OR NEW.deposit_id !~ '^DEP-[0-9]{4}-[0-9]{5}$' THEN
    NEW.legacy_deposit_id := coalesce(NEW.legacy_deposit_id, NEW.deposit_id);
    NEW.deposit_id := public.next_document_no('DEP');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_advance_orders_year_number ON public.advance_orders;
CREATE TRIGGER trg_advance_orders_year_number
  BEFORE INSERT ON public.advance_orders
  FOR EACH ROW EXECUTE FUNCTION public.advance_orders_year_number();

-- ------------------------------------------------------------------ old invoice links keep working
CREATE OR REPLACE FUNCTION public.get_public_invoice_by_number(p_invoice_no TEXT)
RETURNS SETOF public.orders
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT * FROM public.orders
   WHERE invoice_no = NULLIF(BTRIM(p_invoice_no), '')
      OR legacy_invoice_no = NULLIF(BTRIM(p_invoice_no), '')
   ORDER BY (invoice_no = NULLIF(BTRIM(p_invoice_no), '')) DESC
   LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION public.get_public_invoice_by_number(TEXT) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_document_no(TEXT) TO authenticated;

-- ==================== 20261224_0046_advance_completion_year_numbers.sql ====================
DROP TABLE IF EXISTS pg_temp.inv_map;
DROP TABLE IF EXISTS pg_temp.dep_map;
-- Migration 0046: completing an advance order also gives an INV-YYYY-NNNNN bill number
-- 0045 switched normal billing to year numbers, but complete_advance_order and
-- complete_advance_order_v2 still took the old 8-digit sequence (bill "00000006").
-- This rewrites both functions to use next_document_no('INV') and renumbers any bill
-- still carrying an old-style number, keeping the old one in legacy_invoice_no.
-- Safe to run more than once.

-- ------------------------------------------------------------------ the two completion functions
DO $$
DECLARE
  f   RECORD;
  def TEXT;
BEGIN
  FOR f IN
    SELECT p.oid
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public'
       AND p.proname IN ('complete_advance_order', 'complete_advance_order_v2')
  LOOP
    def := pg_get_functiondef(f.oid);
    IF def ~ 'LPAD\(nextval\(''public\.invoice_number_seq''\)::TEXT, 8, ''0''\)' THEN
      def := regexp_replace(def, 'LPAD\(nextval\(''public\.invoice_number_seq''\)::TEXT, 8, ''0''\)', 'public.next_document_no(''INV'')', 'g');
      EXECUTE def;
    END IF;
  END LOOP;
END $$;

-- ------------------------------------------------------------------ renumber bills made the old way since 0045
CREATE TEMP TABLE inv_map (id UUID, old_no TEXT, new_no TEXT) ON COMMIT DROP;

DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT id, invoice_no FROM public.orders
     WHERE invoice_no !~ '^INV-[0-9]{4}-[0-9]{5}$'
     ORDER BY created_at, invoice_no
  LOOP
    INSERT INTO inv_map VALUES (r.id, r.invoice_no, public.next_document_no('INV'));
  END LOOP;
END $$;

UPDATE public.orders o
   SET legacy_invoice_no = coalesce(o.legacy_invoice_no, m.old_no),
       invoice_no = m.new_no
  FROM inv_map m
 WHERE o.id = m.id;

UPDATE public.order_returns r SET invoice_no = m.new_no FROM inv_map m WHERE r.invoice_no = m.old_no;
UPDATE public.order_returns r SET exchange_invoice_no = m.new_no FROM inv_map m WHERE r.exchange_invoice_no = m.old_no;
UPDATE public.advance_orders a SET invoice_number = m.new_no FROM inv_map m WHERE a.invoice_number = m.old_no;
UPDATE public.advance_order_timeline t SET remarks = m.new_no FROM inv_map m WHERE t.event_type = 'invoice_generated' AND t.remarks = m.old_no;
UPDATE public.inventory_movements v SET reference_id = m.new_no FROM inv_map m WHERE v.reference_id = m.old_no;
UPDATE public.inventory_movements v SET note = replace(v.note, '(Invoice: ' || m.old_no || ')', '(Invoice: ' || m.new_no || ')')
  FROM inv_map m WHERE v.note LIKE '%(Invoice: ' || m.old_no || ')%';
UPDATE public.loyalty_ledger l SET order_id = m.new_no FROM inv_map m WHERE l.order_id = m.old_no;
UPDATE public.loyalty_vouchers v SET data = jsonb_set(v.data, '{invoiceNo}', to_jsonb(m.new_no))
  FROM inv_map m WHERE v.data ->> 'invoiceNo' = m.old_no;

-- ==================== 20261226_0047_program_switches.sql ====================
-- Membership & loyalty on/off switches (same as Daddy's Home): which programmes run on bills,
-- and which one a customer gets when they have both.
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS program_mode TEXT NOT NULL DEFAULT 'both';
ALTER TABLE public.store_settings DROP CONSTRAINT IF EXISTS store_settings_program_mode_check;
ALTER TABLE public.store_settings ADD CONSTRAINT store_settings_program_mode_check CHECK (program_mode IN ('off', 'membership', 'loyalty', 'both'));
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS program_priority TEXT NOT NULL DEFAULT 'membership';
ALTER TABLE public.store_settings DROP CONSTRAINT IF EXISTS store_settings_program_priority_check;
ALTER TABLE public.store_settings ADD CONSTRAINT store_settings_program_priority_check CHECK (program_priority IN ('membership', 'loyalty'));
NOTIFY pgrst, 'reload schema';

-- ==================== 20261227_0048_lock_billed_advance_orders.sql ====================
-- An advance order whose final bill has been made stays Completed: it cannot be moved back to
-- Pending / Ready (which offered to take the balance again and failed with "Invoice already generated").

-- 1. Put back orders that were reopened after billing.
UPDATE public.advance_orders
   SET status = 'completed', updated_at = NOW()
 WHERE completed_order_id IS NOT NULL
   AND status <> 'completed';

-- 2. Keep them that way.
CREATE OR REPLACE FUNCTION public.keep_billed_advance_completed()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.completed_order_id IS NOT NULL AND NEW.completed_order_id IS NOT NULL AND NEW.status <> 'completed' THEN
    NEW.status := 'completed';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_keep_billed_advance_completed ON public.advance_orders;
CREATE TRIGGER trg_keep_billed_advance_completed
  BEFORE UPDATE OF status ON public.advance_orders
  FOR EACH ROW EXECUTE FUNCTION public.keep_billed_advance_completed();

DROP TABLE IF EXISTS pg_temp.inv_map;
DROP TABLE IF EXISTS pg_temp.dep_map;

-- refresh the API so the app sees the new columns at once
NOTIFY pgrst, 'reload schema';

COMMIT;
