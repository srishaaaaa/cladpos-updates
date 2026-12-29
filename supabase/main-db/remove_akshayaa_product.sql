-- Remove the product "akshayaa" (with its sizes and barcodes) and its stock movements.
-- Run in Supabase > SQL Editor of the MAIN project. Stops without changing anything
-- if no product, or more than one product, has that name.
DO $$
DECLARE
  n INT;
  pid BIGINT;
  moves INT;
BEGIN
  SELECT count(*) INTO n FROM public.products WHERE lower(btrim(name)) = 'akshayaa';
  IF n <> 1 THEN
    RAISE EXCEPTION 'Expected exactly 1 product named akshayaa, found %. Nothing was changed.', n;
  END IF;
  SELECT id INTO pid FROM public.products WHERE lower(btrim(name)) = 'akshayaa';

  DELETE FROM public.inventory_movements
   WHERE product_id = pid
      OR variant_id IN (SELECT id FROM public.product_variants WHERE product_id = pid);
  GET DIAGNOSTICS moves = ROW_COUNT;

  -- sizes and barcodes go with the product (ON DELETE CASCADE)
  DELETE FROM public.products WHERE id = pid;

  RAISE NOTICE 'Removed product akshayaa (id %) and % stock movement(s).', pid, moves;
END $$;
