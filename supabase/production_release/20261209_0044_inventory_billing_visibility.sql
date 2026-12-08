-- Inventory like the reference POS: a product can be hidden from the billing panel, and each size can
-- have its own low-stock alert limit (NULL = use the product's limit).
-- Safe to run more than once.
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS show_in_billing BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE public.product_variants
  ADD COLUMN IF NOT EXISTS low_stock_alert NUMERIC(12,3);

NOTIFY pgrst, 'reload schema';
