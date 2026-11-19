BEGIN;

CREATE FUNCTION public.save_driving_score(
    p_driver_id UUID,
    p_trip_id UUID,
    p_value NUMERIC,
    p_source TEXT,
    p_scored_at TIMESTAMPTZ DEFAULT now()
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
    IF p_value IS NULL
       OR NOT (p_value BETWEEN 0 AND 100) THEN
        RAISE EXCEPTION 'Score must be between 0 and 100.'
            USING ERRCODE = '22023';
    END IF;

    IF p_source IS NULL
       OR p_source NOT IN ('mock', 'external') THEN
        RAISE EXCEPTION 'Invalid score source.'
            USING ERRCODE = '22023';
    END IF;

    IF p_scored_at IS NULL THEN
        RAISE EXCEPTION 'Score timestamp is required.'
            USING ERRCODE = '22023';
    END IF;

    -- Check ownership and lock the completed trip while saving.
    PERFORM 1
    FROM public.trips
    WHERE trip_id = p_trip_id
      AND driver_id = p_driver_id
      AND end_time IS NOT NULL
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Completed trip not found for this driver.'
            USING ERRCODE = 'P0002';
    END IF;

    -- A retry keeps the score already stored for this trip.
    INSERT INTO public.driving_scores (
        trip_id,
        value,
        source,
        scored_at
    )
    VALUES (
        p_trip_id,
        p_value,
        p_source,
        p_scored_at
    )
    ON CONFLICT (trip_id) DO NOTHING;

    UPDATE public.trips
    SET scoring_status = 'completed'
    WHERE trip_id = p_trip_id
      AND driver_id = p_driver_id;

    RETURN p_trip_id;
END;
$$;

-- Only the backend may call this function.
REVOKE EXECUTE ON FUNCTION public.save_driving_score(
    UUID, UUID, NUMERIC, TEXT, TIMESTAMPTZ
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.save_driving_score(
    UUID, UUID, NUMERIC, TEXT, TIMESTAMPTZ
) TO service_role;

GRANT UPDATE (scoring_status)
    ON public.trips TO service_role;

COMMIT;