BEGIN;

ALTER TABLE public.driving_scores DROP CONSTRAINT valid_assessment_details;
ALTER TABLE public.driving_scores ADD CONSTRAINT valid_assessment_details CHECK (
  CASE WHEN source = 'rule_based' THEN COALESCE(
    jsonb_typeof(details) = 'object' AND
    details->>'engine_version' = 'drivesense-v1' AND
    details->>'rule_version' IN ('rules-v1-proposed', 'rules-v2-gps-fallback', 'rules-v3-gps-70', 'rules-v4-gps-speeding') AND
    jsonb_typeof(details->'coverage') = 'object' AND
    jsonb_typeof(details->'deductions') = 'object' AND
    jsonb_typeof(details->'events') = 'array' AND
    jsonb_typeof(details->'reasons') = 'array' AND
    octet_length(details::TEXT) <= 2097152 AND
    CASE details->>'status'
      WHEN 'sufficient' THEN value IS NOT NULL AND value = round(value) AND jsonb_array_length(details->'reasons') = 0
      WHEN 'insufficient_data' THEN value IS NULL AND jsonb_array_length(details->'reasons') > 0
      ELSE FALSE
    END, FALSE)
  ELSE value IS NOT NULL AND details IS NULL END
);

CREATE OR REPLACE FUNCTION public.request_scoring_job(p_driver_id UUID,p_trip_id UUID,p_action TEXT)
RETURNS TEXT LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE t public.trips%ROWTYPE; j public.scoring_jobs%ROWTYPE; s public.driving_scores%ROWTYPE;
BEGIN
  IF p_action NOT IN ('retry','rescore') OR p_action IS NULL THEN RETURN 'conflict'; END IF;
  SELECT * INTO t FROM public.trips WHERE trip_id=p_trip_id AND driver_id=p_driver_id AND end_time IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  SELECT * INTO j FROM public.scoring_jobs WHERE trip_id=p_trip_id FOR UPDATE;
  IF t.scoring_status='processing' THEN RETURN 'processing'; END IF;
  IF j.manual_requested_at > pg_catalog.clock_timestamp()-INTERVAL '1 minute' THEN RETURN 'cooldown'; END IF;
  SELECT * INTO s FROM public.driving_scores WHERE trip_id=p_trip_id;
  IF p_action='rescore' THEN
    IF s.trip_id IS NULL OR (s.source='rule_based' AND s.details->>'engine_version'='drivesense-v1'
      AND s.details->>'rule_version'='rules-v4-gps-speeding') THEN RETURN 'conflict'; END IF;
    INSERT INTO public.driving_score_history(trip_id,reason,assessment)
      VALUES(p_trip_id,'explicit_version_upgrade',to_jsonb(s));
    DELETE FROM public.driving_scores WHERE trip_id=p_trip_id;
  ELSE
    IF s.trip_id IS NOT NULL OR t.scoring_status<>'failed' OR COALESCE(t.scoring_failure_code,'') NOT IN
      ('timeout','rate_limited','service_unavailable','storage_error') THEN RETURN 'conflict'; END IF;
  END IF;
  UPDATE public.trips SET scoring_status='pending',scoring_attempt_id=NULL,
    scoring_started_at=NULL,scoring_failure_code=NULL WHERE trip_id=p_trip_id;
  INSERT INTO public.scoring_jobs(trip_id,manual_requested_at) VALUES(p_trip_id,pg_catalog.clock_timestamp())
    ON CONFLICT(trip_id) DO UPDATE SET state='queued',attempts=0,available_at=pg_catalog.clock_timestamp(),
      lease_id=NULL,lease_until=NULL,failure_code=NULL,manual_requested_at=pg_catalog.clock_timestamp();
  RETURN 'queued';
END;
$$;

COMMIT;
