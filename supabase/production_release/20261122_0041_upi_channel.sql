-- ====================================================================
-- Migration 0041: How a UPI payment reached the shop (ported from daddys-mens)
--   counter_qr, whatsapp_link, guest_phone, gpay_number, other. Kept with the bill so payments from a
--   WhatsApp link, the counter QR and a guest's phone can be told apart in reports.
-- Safe to run multiple times.
-- ====================================================================

ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS upi_channel TEXT;

NOTIFY pgrst, 'reload schema';
