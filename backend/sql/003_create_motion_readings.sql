BEGIN;

CREATE TABLE public.motion_readings (
    reading_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id UUID NOT NULL
        REFERENCES public.trips(trip_id) ON DELETE CASCADE,
    recorded_at TIMESTAMPTZ NOT NULL,
    accel_x DOUBLE PRECISION NOT NULL,
    accel_y DOUBLE PRECISION NOT NULL,
    accel_z DOUBLE PRECISION NOT NULL,
    unit TEXT NOT NULL
);

CREATE INDEX motion_readings_trip_time_idx
    ON public.motion_readings (trip_id, recorded_at);

ALTER TABLE public.motion_readings ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON public.motion_readings TO service_role;

COMMIT;