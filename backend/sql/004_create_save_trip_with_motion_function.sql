BEGIN;

CREATE FUNCTION public.save_trip_with_motion(
    p_driver_id UUID,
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
    new_trip_id UUID;
BEGIN
    IF p_motion_readings IS NULL
       OR jsonb_typeof(p_motion_readings) <> 'array' THEN
        RAISE EXCEPTION 'Motion readings must be an array';
    END IF;

    new_trip_id := public.save_trip(
        p_driver_id,
        p_start_time,
        p_end_time,
        p_readings
    );

    INSERT INTO public.motion_readings (
        trip_id, recorded_at, accel_x, accel_y, accel_z, unit
    )
    SELECT
        new_trip_id,
        reading.recorded_at,
        reading.accel_x,
        reading.accel_y,
        reading.accel_z,
        reading.unit
    FROM jsonb_to_recordset(p_motion_readings) AS reading(
        recorded_at TIMESTAMPTZ,
        accel_x DOUBLE PRECISION,
        accel_y DOUBLE PRECISION,
        accel_z DOUBLE PRECISION,
        unit TEXT
    );

    RETURN new_trip_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.save_trip_with_motion(
    UUID, TIMESTAMPTZ, TIMESTAMPTZ, JSONB, JSONB
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.save_trip_with_motion(
    UUID, TIMESTAMPTZ, TIMESTAMPTZ, JSONB, JSONB
) TO service_role;

COMMIT;