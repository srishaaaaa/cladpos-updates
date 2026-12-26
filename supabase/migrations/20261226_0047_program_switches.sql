-- Membership & loyalty on/off switches (same as Daddy's Home): which programmes run on bills,
-- and which one a customer gets when they have both.
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS program_mode TEXT NOT NULL DEFAULT 'both';
ALTER TABLE public.store_settings DROP CONSTRAINT IF EXISTS store_settings_program_mode_check;
ALTER TABLE public.store_settings ADD CONSTRAINT store_settings_program_mode_check CHECK (program_mode IN ('off', 'membership', 'loyalty', 'both'));
ALTER TABLE public.store_settings ADD COLUMN IF NOT EXISTS program_priority TEXT NOT NULL DEFAULT 'membership';
ALTER TABLE public.store_settings DROP CONSTRAINT IF EXISTS store_settings_program_priority_check;
ALTER TABLE public.store_settings ADD CONSTRAINT store_settings_program_priority_check CHECK (program_priority IN ('membership', 'loyalty'));
NOTIFY pgrst, 'reload schema';
