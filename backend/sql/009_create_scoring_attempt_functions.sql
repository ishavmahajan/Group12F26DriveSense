BEGIN;

CREATE FUNCTION public.claim_trip_scoring(
    p_driver_id UUID,
    p_trip_id UUID,
    p_attempt_id UUID
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    current_status TEXT;
    started_at TIMESTAMPTZ;
BEGIN
    IF p_attempt_id IS NULL THEN
        RAISE EXCEPTION 'A scoring attempt ID is required.'
            USING ERRCODE = '22023';
    END IF;

    SELECT scoring_status, scoring_started_at
    INTO current_status, started_at
    FROM public.trips
    WHERE trip_id = p_trip_id
      AND driver_id = p_driver_id
      AND end_time IS NOT NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN 'not_found';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.driving_scores WHERE trip_id = p_trip_id
    ) THEN
        UPDATE public.trips
        SET scoring_status = 'completed',
            scoring_attempt_id = NULL,
            scoring_started_at = NULL,
            scoring_failure_code = NULL
        WHERE trip_id = p_trip_id;

        RETURN 'completed';
    END IF;

    IF current_status = 'completed'
       OR current_status NOT IN ('pending', 'processing', 'failed') THEN
        RETURN 'inconsistent';
    END IF;

    -- Allow a crashed worker's claim to be replaced after two minutes.
    -- The old token will no longer be allowed to save or mark failure.
    IF current_status = 'processing'
       AND started_at > pg_catalog.clock_timestamp() - INTERVAL '2 minutes' THEN
        RETURN 'processing';
    END IF;

    UPDATE public.trips
    SET scoring_status = 'processing',
        scoring_attempt_id = p_attempt_id,
        scoring_started_at = pg_catalog.clock_timestamp(),
        scoring_failure_code = NULL
    WHERE trip_id = p_trip_id;

    RETURN 'claimed';
END;
$$;

CREATE FUNCTION public.complete_trip_scoring(
    p_driver_id UUID,
    p_trip_id UUID,
    p_attempt_id UUID,
    p_value NUMERIC,
    p_source TEXT,
    p_scored_at TIMESTAMPTZ DEFAULT now()
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    current_status TEXT;
    current_attempt UUID;
    saved_trip_id UUID;
BEGIN
    IF p_attempt_id IS NULL THEN
        RAISE EXCEPTION 'A scoring attempt ID is required.'
            USING ERRCODE = '22023';
    END IF;

    SELECT scoring_status, scoring_attempt_id
    INTO current_status, current_attempt
    FROM public.trips
    WHERE trip_id = p_trip_id
      AND driver_id = p_driver_id
      AND end_time IS NOT NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Completed trip not found for this driver.'
            USING ERRCODE = 'P0002';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.driving_scores WHERE trip_id = p_trip_id
    ) THEN
        RETURN p_trip_id;
    END IF;

    IF current_status <> 'processing'
       OR current_attempt IS DISTINCT FROM p_attempt_id THEN
        RAISE EXCEPTION 'This scoring attempt no longer owns the trip.'
            USING ERRCODE = '40001';
    END IF;

    saved_trip_id := public.save_driving_score(
        p_driver_id, p_trip_id, p_value, p_source, p_scored_at
    );

    UPDATE public.trips
    SET scoring_attempt_id = NULL,
        scoring_started_at = NULL,
        scoring_failure_code = NULL
    WHERE trip_id = p_trip_id;

    RETURN saved_trip_id;
END;
$$;

CREATE FUNCTION public.fail_trip_scoring(
    p_driver_id UUID,
    p_trip_id UUID,
    p_attempt_id UUID,
    p_failure_code TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    IF p_failure_code IS NULL
       OR p_failure_code NOT IN (
           'timeout', 'rate_limited', 'service_unavailable',
           'invalid_input', 'invalid_response', 'storage_error',
           'scoring_failed'
       ) THEN
        RAISE EXCEPTION 'Invalid scoring failure code.'
            USING ERRCODE = '22023';
    END IF;

    UPDATE public.trips
    SET scoring_status = 'failed',
        scoring_failure_code = p_failure_code,
        scoring_attempt_id = NULL,
        scoring_started_at = NULL
    WHERE trip_id = p_trip_id
      AND driver_id = p_driver_id
      AND end_time IS NOT NULL
      AND scoring_status = 'processing'
      AND scoring_attempt_id = p_attempt_id
      AND NOT EXISTS (
          SELECT 1 FROM public.driving_scores WHERE trip_id = p_trip_id
      );

    RETURN FOUND;
END;
$$;

REVOKE EXECUTE ON FUNCTION
    public.claim_trip_scoring(UUID, UUID, UUID),
    public.complete_trip_scoring(UUID, UUID, UUID, NUMERIC, TEXT, TIMESTAMPTZ),
    public.fail_trip_scoring(UUID, UUID, UUID, TEXT)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
    public.claim_trip_scoring(UUID, UUID, UUID),
    public.complete_trip_scoring(UUID, UUID, UUID, NUMERIC, TEXT, TIMESTAMPTZ),
    public.fail_trip_scoring(UUID, UUID, UUID, TEXT)
TO service_role;

COMMIT;