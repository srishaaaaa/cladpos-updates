-- Migration 0046: completing an advance order also gives an INV-YYYY-NNNNN bill number
-- 0045 switched normal billing to year numbers, but complete_advance_order and
-- complete_advance_order_v2 still took the old 8-digit sequence (bill "00000006").
-- This rewrites both functions to use next_document_no('INV') and renumbers any bill
-- still carrying an old-style number, keeping the old one in legacy_invoice_no.
-- Safe to run more than once.

BEGIN;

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

COMMIT;
