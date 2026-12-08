-- 0042: a coupon can be limited to the mobile numbers it was sent to.
-- Safe to run more than once. Needs the coupon_sends table from 0029.
ALTER TABLE public.coupons ADD COLUMN IF NOT EXISTS sent_only BOOLEAN NOT NULL DEFAULT FALSE;

NOTIFY pgrst, 'reload schema';
