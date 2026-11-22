BEGIN;

ALTER TABLE public.location_readings ADD COLUMN accuracy_m DOUBLE PRECISION
    CHECK (accuracy_m IS NULL OR (accuracy_m >= 0 AND accuracy_m < 'Infinity'::DOUBLE PRECISION));
ALTER TABLE public.trips ADD COLUMN upload_metadata JSONB;

-- Staging is deliberately separate: existing trip reads and scoring cannot see it.
CREATE TABLE public.trip_uploads (
    upload_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    driver_id UUID NOT NULL REFERENCES public.drivers(driver_id),
    client_trip_id UUID NOT NULL,
    input JSONB NOT NULL,
    status TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'finalized')),
    trip_id UUID REFERENCES public.trips(trip_id),
    manifest JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (driver_id, client_trip_id),
    CHECK ((status = 'uploading' AND trip_id IS NULL AND manifest IS NULL)
        OR (status = 'finalized' AND trip_id IS NOT NULL AND manifest IS NOT NULL))
);
CREATE TABLE public.trip_upload_chunks (
    upload_id UUID NOT NULL REFERENCES public.trip_uploads(upload_id) ON DELETE CASCADE,
    sequence INTEGER NOT NULL CHECK (sequence BETWEEN 0 AND 199),
    payload JSONB NOT NULL,
    PRIMARY KEY (upload_id, sequence),
    CHECK (jsonb_typeof(payload->'readings') = 'array'),
    CHECK (jsonb_typeof(payload->'motion_readings') = 'array'),
    CHECK (jsonb_array_length(payload->'readings') <= 1000),
    CHECK (jsonb_array_length(payload->'motion_readings') <= 1000),
    CHECK (jsonb_array_length(payload->'readings') + jsonb_array_length(payload->'motion_readings') > 0)
);
ALTER TABLE public.trip_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_upload_chunks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.trip_uploads, public.trip_upload_chunks FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.trip_uploads, public.trip_upload_chunks TO service_role;

CREATE FUNCTION public.create_trip_upload(p_driver_id UUID, p_input JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    existing public.trip_uploads%ROWTYPE;
    client_id UUID := (p_input->>'client_trip_id')::UUID;
BEGIN
    IF client_id IS NULL OR (p_input->>'schema_version')::INTEGER IS DISTINCT FROM 1
       OR (p_input->>'end_time')::TIMESTAMPTZ <= (p_input->>'start_time')::TIMESTAMPTZ
       OR (p_input->>'end_time')::TIMESTAMPTZ - (p_input->>'start_time')::TIMESTAMPTZ > INTERVAL '2 hours'
       OR (p_input->>'expected_gps_count')::INTEGER NOT BETWEEN 0 AND 10000
       OR (p_input->>'expected_motion_count')::INTEGER NOT BETWEEN 0 AND 80000 THEN
        RETURN jsonb_build_object('outcome', 'invalid');
    END IF;
    -- Same lock key as save_trip_idempotent: legacy and chunked saves serialize.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_driver_id::TEXT || ':' || client_id::TEXT, 0));
    SELECT * INTO existing FROM public.trip_uploads
        WHERE driver_id = p_driver_id AND client_trip_id = client_id;
    IF FOUND THEN
        IF existing.input <> p_input THEN RETURN jsonb_build_object('outcome', 'conflict'); END IF;
        RETURN jsonb_build_object('outcome', 'existing', 'upload_id', existing.upload_id, 'status', existing.status, 'trip_id', existing.trip_id);
    END IF;
    IF EXISTS (SELECT 1 FROM public.trips WHERE driver_id = p_driver_id AND client_trip_id = client_id) THEN
        RETURN jsonb_build_object('outcome', 'conflict');
    END IF;
    INSERT INTO public.trip_uploads(driver_id, client_trip_id, input)
        VALUES (p_driver_id, client_id, p_input) RETURNING * INTO existing;
    RETURN jsonb_build_object('outcome', 'created', 'upload_id', existing.upload_id, 'status', existing.status, 'trip_id', NULL);
END;
$$;

CREATE FUNCTION public.get_trip_upload(p_driver_id UUID, p_upload_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    upload public.trip_uploads%ROWTYPE;
    progress JSONB;
BEGIN
    SELECT * INTO upload FROM public.trip_uploads WHERE upload_id = p_upload_id AND driver_id = p_driver_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
    SELECT jsonb_build_object(
        'received_sequences', COALESCE(jsonb_agg(sequence ORDER BY sequence), '[]'::JSONB),
        'received_gps_count', COALESCE(sum(jsonb_array_length(payload->'readings')), 0),
        'received_motion_count', COALESCE(sum(jsonb_array_length(payload->'motion_readings')), 0)
    ) INTO progress FROM public.trip_upload_chunks WHERE upload_id = p_upload_id;
    RETURN progress || jsonb_build_object('outcome', 'ok', 'upload_id', upload.upload_id,
        'client_trip_id', upload.client_trip_id, 'status', upload.status, 'trip_id', upload.trip_id);
END;
$$;

CREATE FUNCTION public.put_trip_upload_chunk(p_driver_id UUID, p_upload_id UUID, p_sequence INTEGER, p_chunk JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    upload public.trip_uploads%ROWTYPE;
    existing JSONB;
    gps_total INTEGER;
    motion_total INTEGER;
BEGIN
    SELECT * INTO upload FROM public.trip_uploads WHERE upload_id = p_upload_id AND driver_id = p_driver_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
    SELECT payload INTO existing FROM public.trip_upload_chunks WHERE upload_id = p_upload_id AND sequence = p_sequence;
    IF FOUND THEN
        IF existing = p_chunk THEN RETURN jsonb_build_object('outcome', 'existing', 'upload_id', p_upload_id); END IF;
        RETURN jsonb_build_object('outcome', 'conflict');
    END IF;
    IF upload.status <> 'uploading' THEN RETURN jsonb_build_object('outcome', 'conflict'); END IF;
    IF p_sequence IS NULL OR p_sequence NOT BETWEEN 0 AND 199
       OR jsonb_typeof(p_chunk->'readings') IS DISTINCT FROM 'array'
       OR jsonb_typeof(p_chunk->'motion_readings') IS DISTINCT FROM 'array' THEN
        RETURN jsonb_build_object('outcome', 'invalid');
    END IF;
    IF jsonb_array_length(p_chunk->'readings') > 1000 OR jsonb_array_length(p_chunk->'motion_readings') > 1000
       OR jsonb_array_length(p_chunk->'readings') + jsonb_array_length(p_chunk->'motion_readings') = 0 THEN
        RETURN jsonb_build_object('outcome', 'invalid');
    END IF;
    IF EXISTS (
        SELECT 1 FROM jsonb_array_elements((p_chunk->'readings') || (p_chunk->'motion_readings')) r
        WHERE (r->>'recorded_at')::TIMESTAMPTZ < (upload.input->>'start_time')::TIMESTAMPTZ
           OR (r->>'recorded_at')::TIMESTAMPTZ > (upload.input->>'end_time')::TIMESTAMPTZ
    ) THEN RETURN jsonb_build_object('outcome', 'invalid'); END IF;
    SELECT COALESCE(sum(jsonb_array_length(payload->'readings')), 0), COALESCE(sum(jsonb_array_length(payload->'motion_readings')), 0)
        INTO gps_total, motion_total FROM public.trip_upload_chunks WHERE upload_id = p_upload_id;
    IF gps_total + jsonb_array_length(p_chunk->'readings') > (upload.input->>'expected_gps_count')::INTEGER
       OR motion_total + jsonb_array_length(p_chunk->'motion_readings') > (upload.input->>'expected_motion_count')::INTEGER THEN
        RETURN jsonb_build_object('outcome', 'conflict');
    END IF;
    INSERT INTO public.trip_upload_chunks(upload_id, sequence, payload) VALUES (p_upload_id, p_sequence, p_chunk);
    RETURN jsonb_build_object('outcome', 'created', 'upload_id', p_upload_id);
END;
$$;

CREATE FUNCTION public.finalize_trip_upload(p_driver_id UUID, p_upload_id UUID, p_manifest JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    upload public.trip_uploads%ROWTYPE;
    chunk_total INTEGER;
    gps_total INTEGER;
    motion_total INTEGER;
    max_sequence INTEGER;
    new_trip UUID;
    score_status TEXT;
    stream TEXT;
BEGIN
    SELECT * INTO upload FROM public.trip_uploads WHERE upload_id = p_upload_id AND driver_id = p_driver_id;
    IF NOT FOUND THEN RETURN jsonb_build_object('outcome', 'not_found'); END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_driver_id::TEXT || ':' || upload.client_trip_id::TEXT, 0));
    SELECT * INTO upload FROM public.trip_uploads WHERE upload_id = p_upload_id AND driver_id = p_driver_id FOR UPDATE;
    IF upload.status = 'finalized' THEN
        IF upload.manifest <> p_manifest THEN RETURN jsonb_build_object('outcome', 'conflict'); END IF;
        SELECT scoring_status INTO score_status FROM public.trips WHERE trip_id = upload.trip_id;
        RETURN jsonb_build_object('outcome', 'existing', 'trip_id', upload.trip_id, 'scoring_status', score_status);
    END IF;
    SELECT count(*), max(sequence), COALESCE(sum(jsonb_array_length(payload->'readings')), 0), COALESCE(sum(jsonb_array_length(payload->'motion_readings')), 0)
        INTO chunk_total, max_sequence, gps_total, motion_total FROM public.trip_upload_chunks WHERE upload_id = p_upload_id;
    IF chunk_total <> (p_manifest->>'chunk_count')::INTEGER
       OR COALESCE(max_sequence, -1) <> chunk_total - 1
       OR gps_total <> (p_manifest->>'gps_count')::INTEGER
       OR motion_total <> (p_manifest->>'motion_count')::INTEGER
       OR gps_total <> (upload.input->>'expected_gps_count')::INTEGER
       OR motion_total <> (upload.input->>'expected_motion_count')::INTEGER THEN
        RETURN jsonb_build_object('outcome', 'conflict');
    END IF;
    -- Each stream must strictly increase, even when chunks arrived out of order.
    FOREACH stream IN ARRAY ARRAY['readings', 'motion_readings'] LOOP
        IF EXISTS (
            SELECT 1 FROM (
                SELECT (r.value->>'recorded_at')::TIMESTAMPTZ AS t,
                    lag((r.value->>'recorded_at')::TIMESTAMPTZ) OVER (ORDER BY c.sequence, r.ordinality) AS previous
                FROM public.trip_upload_chunks c,
                    LATERAL jsonb_array_elements(c.payload->stream) WITH ORDINALITY r(value, ordinality)
                WHERE c.upload_id = p_upload_id
            ) ordered WHERE t <= previous OR t IS NULL
        ) THEN RETURN jsonb_build_object('outcome', 'invalid'); END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM public.trips WHERE driver_id = p_driver_id AND client_trip_id = upload.client_trip_id) THEN
        RETURN jsonb_build_object('outcome', 'conflict');
    END IF;
    INSERT INTO public.trips(driver_id, client_trip_id, start_time, end_time, upload_metadata)
        VALUES (p_driver_id, upload.client_trip_id, (upload.input->>'start_time')::TIMESTAMPTZ,
            (upload.input->>'end_time')::TIMESTAMPTZ, upload.input->'metadata') RETURNING trip_id INTO new_trip;
    INSERT INTO public.location_readings(trip_id, recorded_at, latitude, longitude, speed_mps, accuracy_m)
        SELECT new_trip, r.recorded_at, r.latitude, r.longitude, r.speed_mps, r.accuracy_m
        FROM public.trip_upload_chunks c,
            LATERAL jsonb_to_recordset(c.payload->'readings') r(recorded_at TIMESTAMPTZ, latitude DOUBLE PRECISION, longitude DOUBLE PRECISION, speed_mps DOUBLE PRECISION, accuracy_m DOUBLE PRECISION)
        WHERE c.upload_id = p_upload_id;
    INSERT INTO public.motion_readings(trip_id, recorded_at, accel_x, accel_y, accel_z, unit)
        SELECT new_trip, r.recorded_at, r.accel_x, r.accel_y, r.accel_z, r.unit
        FROM public.trip_upload_chunks c,
            LATERAL jsonb_to_recordset(c.payload->'motion_readings') r(recorded_at TIMESTAMPTZ, accel_x DOUBLE PRECISION, accel_y DOUBLE PRECISION, accel_z DOUBLE PRECISION, unit TEXT)
        WHERE c.upload_id = p_upload_id;
    UPDATE public.trip_uploads SET status = 'finalized', trip_id = new_trip, manifest = p_manifest WHERE upload_id = p_upload_id;
    RETURN jsonb_build_object('outcome', 'created', 'trip_id', new_trip, 'scoring_status', 'pending');
END;
$$;

-- Keep the existing legacy API, while reserving identities claimed by staging.
CREATE OR REPLACE FUNCTION public.save_trip_idempotent(
    p_driver_id UUID, p_client_trip_id UUID, p_start_time TIMESTAMPTZ, p_end_time TIMESTAMPTZ,
    p_readings JSONB, p_motion_readings JSONB
) RETURNS UUID LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE saved_trip_id UUID;
BEGIN
    IF p_client_trip_id IS NULL THEN
        RETURN public.save_trip_with_motion(p_driver_id, p_start_time, p_end_time, p_readings, p_motion_readings);
    END IF;
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_driver_id::TEXT || ':' || p_client_trip_id::TEXT, 0));
    IF EXISTS (SELECT 1 FROM public.trip_uploads WHERE driver_id = p_driver_id AND client_trip_id = p_client_trip_id) THEN
        RAISE EXCEPTION 'Recording uses chunked upload.' USING ERRCODE = 'PT409';
    END IF;
    SELECT trip_id INTO saved_trip_id FROM public.trips WHERE driver_id = p_driver_id AND client_trip_id = p_client_trip_id;
    IF saved_trip_id IS NOT NULL THEN RETURN saved_trip_id; END IF;
    saved_trip_id := public.save_trip_with_motion(p_driver_id, p_start_time, p_end_time, p_readings, p_motion_readings);
    UPDATE public.trips SET client_trip_id = p_client_trip_id WHERE trip_id = saved_trip_id;
    RETURN saved_trip_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION
    public.create_trip_upload(UUID, JSONB), public.get_trip_upload(UUID, UUID),
    public.put_trip_upload_chunk(UUID, UUID, INTEGER, JSONB), public.finalize_trip_upload(UUID, UUID, JSONB)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
    public.create_trip_upload(UUID, JSONB), public.get_trip_upload(UUID, UUID),
    public.put_trip_upload_chunk(UUID, UUID, INTEGER, JSONB), public.finalize_trip_upload(UUID, UUID, JSONB)
TO service_role;

COMMIT;
