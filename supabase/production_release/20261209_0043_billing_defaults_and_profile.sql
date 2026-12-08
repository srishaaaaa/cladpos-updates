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
