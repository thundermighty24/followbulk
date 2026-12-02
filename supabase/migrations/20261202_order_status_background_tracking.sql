ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS provider_status_checked_at timestamptz;

CREATE INDEX IF NOT EXISTS orders_provider_status_check_due_idx
  ON public.orders (provider_status_checked_at, updated_at)
  WHERE provider_order_id IS NOT NULL
    AND btrim(provider_order_id) <> ''
    AND status IN ('pending', 'processing', 'in_progress');

CREATE OR REPLACE FUNCTION public.followbulk_claim_orders_for_status_check(p_limit integer DEFAULT 10)
RETURNS TABLE (
  order_id uuid,
  user_id uuid,
  provider_order_id text,
  order_updated_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY
  WITH candidates AS (
    SELECT o.id
    FROM public.orders AS o
    WHERE o.provider_order_id IS NOT NULL
      AND btrim(o.provider_order_id) <> ''
      AND o.status IN ('pending', 'processing', 'in_progress')
      AND (
        o.provider_status_checked_at IS NULL
        OR o.provider_status_checked_at <= now() - interval '10 minutes'
      )
    ORDER BY
      COALESCE(o.provider_status_checked_at, '-infinity'::timestamptz),
      o.updated_at,
      o.id
    FOR UPDATE SKIP LOCKED
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 10), 1), 10)
  ),
  claimed AS (
    UPDATE public.orders AS o
    SET provider_status_checked_at = now()
    FROM candidates AS c
    WHERE o.id = c.id
    RETURNING o.id, o.user_id, o.provider_order_id, o.updated_at
  )
  SELECT c.id, c.user_id, c.provider_order_id, c.updated_at
  FROM claimed AS c;
END;
$$;

REVOKE ALL ON FUNCTION public.followbulk_claim_orders_for_status_check(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.followbulk_claim_orders_for_status_check(integer)
  TO service_role;
