-- Migration 0045: year-based document numbers
--   Bills:          INV-2026-00001, INV-2026-00002 … (restarts at 00001 each year)
--   Advance orders: DEP-2026-00001, DEP-2026-00002 …
-- New numbers come from one counter table. Existing bills and advance orders are renumbered
-- in date order, and every place that stores the old number is updated. The old number is kept
-- (legacy_invoice_no / legacy_deposit_id) so invoice links already sent on WhatsApp still open.
-- Safe to run more than once.

BEGIN;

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

COMMIT;
