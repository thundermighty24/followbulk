-- Followbulk production hardening
-- Duplicate indexes are removed only after confirming identical definitions.
DROP INDEX IF EXISTS public.orders_user_idempotency_uidx;
DROP INDEX IF EXISTS public.wallet_requests_utr_reference_normalized_uidx;

-- Pin trigger helper search paths; trigger behavior is unchanged.
ALTER FUNCTION public.prevent_customer_role_change() SET search_path = '';
ALTER FUNCTION public.set_updated_at() SET search_path = '';

-- Restrict direct API execution of internal trigger/event-trigger functions.
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;

-- Cover existing foreign keys identified by Supabase performance advisor.
CREATE INDEX IF NOT EXISTS orders_service_id_idx ON public.orders (service_id);
CREATE INDEX IF NOT EXISTS wallet_requests_reviewed_by_idx ON public.wallet_requests (reviewed_by);
