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
