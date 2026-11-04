BEGIN;

CREATE FUNCTION public.save_trip(
    p_driver_id UUID,
    p_start_time TIMESTAMPTZ,
    p_end_time TIMESTAMPTZ,
    p_readings JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    new_trip_id UUID;
BEGIN
    IF p_start_time IS NULL
       OR p_end_time IS NULL
       OR p_end_time < p_start_time THEN
        RAISE EXCEPTION 'A completed trip requires valid start and end times';
    END IF;

    IF p_readings IS NULL
       OR jsonb_typeof(p_readings) <> 'array' THEN
        RAISE EXCEPTION 'GPS readings must be an array';
    END IF;

    INSERT INTO public.trips (driver_id, start_time, end_time)
    VALUES (p_driver_id, p_start_time, p_end_time)
    RETURNING trip_id INTO new_trip_id;

    INSERT INTO public.location_readings (
        trip_id, recorded_at, latitude, longitude, speed_mps
    )
    SELECT
        new_trip_id,
        reading.recorded_at,
        reading.latitude,
        reading.longitude,
        reading.speed_mps
    FROM jsonb_to_recordset(p_readings) AS reading(
        recorded_at TIMESTAMPTZ,
        latitude DOUBLE PRECISION,
        longitude DOUBLE PRECISION,
        speed_mps DOUBLE PRECISION
    );

    RETURN new_trip_id;
END;
$$;

-- Only the privileged backend connection can call this function.
REVOKE EXECUTE ON FUNCTION public.save_trip(
    UUID, TIMESTAMPTZ, TIMESTAMPTZ, JSONB
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.save_trip(
    UUID, TIMESTAMPTZ, TIMESTAMPTZ, JSONB
) TO service_role;

GRANT SELECT, INSERT ON public.trips,
    public.location_readings TO service_role;

COMMIT;