BEGIN;

ALTER TABLE public.trips
    ADD COLUMN client_trip_id UUID;

ALTER TABLE public.trips
    ADD CONSTRAINT trips_driver_client_trip_unique
    UNIQUE (driver_id, client_trip_id);

CREATE FUNCTION public.save_trip_idempotent(
    p_driver_id UUID,
    p_client_trip_id UUID,
    p_start_time TIMESTAMPTZ,
    p_end_time TIMESTAMPTZ,
    p_readings JSONB,
    p_motion_readings JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    saved_trip_id UUID;
BEGIN
    -- Older app versions can still save without a client trip ID.
    IF p_client_trip_id IS NULL THEN
        RETURN public.save_trip_with_motion(
            p_driver_id,
            p_start_time,
            p_end_time,
            p_readings,
            p_motion_readings
        );
    END IF;

    -- Serialize simultaneous uploads for this driver and client trip ID.
    PERFORM pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(
            p_driver_id::TEXT || ':' || p_client_trip_id::TEXT,
            0
        )
    );

    SELECT trip_id
    INTO saved_trip_id
    FROM public.trips
    WHERE driver_id = p_driver_id
      AND client_trip_id = p_client_trip_id;

    IF saved_trip_id IS NOT NULL THEN
        RETURN saved_trip_id;
    END IF;

    saved_trip_id := public.save_trip_with_motion(
        p_driver_id,
        p_start_time,
        p_end_time,
        p_readings,
        p_motion_readings
    );

    UPDATE public.trips
    SET client_trip_id = p_client_trip_id
    WHERE trip_id = saved_trip_id;

    RETURN saved_trip_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.save_trip_idempotent(
    UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, JSONB, JSONB
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.save_trip_idempotent(
    UUID, UUID, TIMESTAMPTZ, TIMESTAMPTZ, JSONB, JSONB
) TO service_role;

GRANT UPDATE (client_trip_id) ON public.trips TO service_role;

COMMIT;