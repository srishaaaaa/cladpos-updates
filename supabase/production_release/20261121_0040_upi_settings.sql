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
