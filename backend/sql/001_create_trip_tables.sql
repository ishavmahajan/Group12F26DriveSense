BEGIN;

-- Each driver belongs to an existing Supabase Auth account.
CREATE TABLE public.drivers (
    driver_id UUID PRIMARY KEY REFERENCES auth.users(id),
    name TEXT NOT NULL
);

-- Store each trip and the driver who recorded it.
CREATE TABLE public.trips (
    trip_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    driver_id UUID NOT NULL REFERENCES public.drivers(driver_id),
    start_time TIMESTAMPTZ NOT NULL,
    end_time TIMESTAMPTZ,
    scoring_status TEXT NOT NULL DEFAULT 'pending',

    CONSTRAINT valid_trip_times
        CHECK (end_time IS NULL OR end_time >= start_time)
);

-- Store the GPS readings collected during a trip.
CREATE TABLE public.location_readings (
    reading_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    trip_id UUID NOT NULL
        REFERENCES public.trips(trip_id) ON DELETE CASCADE,
    recorded_at TIMESTAMPTZ NOT NULL,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    speed_mps DOUBLE PRECISION,

    CONSTRAINT valid_latitude
        CHECK (latitude BETWEEN -90 AND 90),

    CONSTRAINT valid_longitude
        CHECK (longitude BETWEEN -180 AND 180),

    CONSTRAINT valid_speed
        CHECK (speed_mps IS NULL OR speed_mps >= 0)
);

-- Support retrieving a driver's trips and each trip's readings.
CREATE INDEX trips_driver_start_idx
    ON public.trips (driver_id, start_time DESC);

CREATE INDEX location_readings_trip_time_idx
    ON public.location_readings (trip_id, recorded_at);

-- Access policies will be added with account-based access.
ALTER TABLE public.drivers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.location_readings ENABLE ROW LEVEL SECURITY;

COMMIT;