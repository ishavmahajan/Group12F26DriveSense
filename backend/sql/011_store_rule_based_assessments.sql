BEGIN;

ALTER TABLE public.driving_scores ALTER COLUMN value DROP NOT NULL;
ALTER TABLE public.driving_scores ADD COLUMN details JSONB;
ALTER TABLE public.driving_scores DROP CONSTRAINT valid_driving_score_source;
ALTER TABLE public.driving_scores ADD CONSTRAINT valid_driving_score_source
  CHECK (source IN ('mock', 'external', 'rule_based'));
ALTER TABLE public.driving_scores ADD CONSTRAINT valid_assessment_details CHECK (
  CASE WHEN source = 'rule_based' THEN COALESCE(
    jsonb_typeof(details) = 'object' AND
    details->>'engine_version' = 'drivesense-v1' AND
    details->>'rule_version' = 'rules-v1-proposed' AND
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

CREATE FUNCTION public.complete_rule_based_assessment(
  p_driver_id UUID, p_trip_id UUID, p_attempt_id UUID,
  p_value NUMERIC, p_scored_at TIMESTAMPTZ, p_details JSONB
) RETURNS UUID
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  current_status TEXT;
  current_attempt UUID;
BEGIN
  IF p_attempt_id IS NULL OR p_scored_at IS NULL OR p_details IS NULL THEN
    RAISE EXCEPTION 'Assessment fields are required.' USING ERRCODE = '22023';
  END IF;
  SELECT scoring_status, scoring_attempt_id INTO current_status, current_attempt
  FROM public.trips WHERE trip_id=p_trip_id AND driver_id=p_driver_id AND end_time IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Completed trip not found.' USING ERRCODE='P0002'; END IF;
  -- Same identity and lock as legacy completion; never replace a saved demo/result.
  IF EXISTS (SELECT 1 FROM public.driving_scores WHERE trip_id=p_trip_id) THEN RETURN p_trip_id; END IF;
  IF current_status <> 'processing' OR current_attempt IS DISTINCT FROM p_attempt_id THEN
    RAISE EXCEPTION 'Scoring attempt no longer owns the trip.' USING ERRCODE='40001';
  END IF;
  INSERT INTO public.driving_scores(trip_id,value,source,scored_at,details)
  VALUES(p_trip_id,p_value,'rule_based',p_scored_at,p_details);
  UPDATE public.trips SET scoring_status=CASE WHEN p_details->>'status'='insufficient_data' THEN 'insufficient_data' ELSE 'completed' END,
    scoring_attempt_id=NULL, scoring_started_at=NULL, scoring_failure_code=NULL WHERE trip_id=p_trip_id;
  RETURN p_trip_id;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.complete_rule_based_assessment(UUID,UUID,UUID,NUMERIC,TIMESTAMPTZ,JSONB) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complete_rule_based_assessment(UUID,UUID,UUID,NUMERIC,TIMESTAMPTZ,JSONB) TO service_role;

-- Preserve the existing claim/lease behavior; reconcile the saved result's status.
CREATE OR REPLACE FUNCTION public.claim_trip_scoring(p_driver_id UUID,p_trip_id UUID,p_attempt_id UUID)
RETURNS TEXT LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE current_status TEXT; started_at TIMESTAMPTZ;
BEGIN
  IF p_attempt_id IS NULL THEN RAISE EXCEPTION 'A scoring attempt ID is required.' USING ERRCODE='22023'; END IF;
  SELECT scoring_status,scoring_started_at INTO current_status,started_at FROM public.trips
  WHERE trip_id=p_trip_id AND driver_id=p_driver_id AND end_time IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN 'not_found'; END IF;
  IF EXISTS(SELECT 1 FROM public.driving_scores WHERE trip_id=p_trip_id) THEN
    UPDATE public.trips SET scoring_status=CASE WHEN EXISTS(SELECT 1 FROM public.driving_scores
      WHERE trip_id=p_trip_id AND source='rule_based' AND details->>'status'='insufficient_data') THEN 'insufficient_data' ELSE 'completed' END,
      scoring_attempt_id=NULL,scoring_started_at=NULL,scoring_failure_code=NULL WHERE trip_id=p_trip_id;
    RETURN 'completed';
  END IF;
  IF current_status NOT IN ('pending','processing','failed') THEN RETURN 'inconsistent'; END IF;
  IF current_status='processing' AND started_at > pg_catalog.clock_timestamp()-INTERVAL '2 minutes' THEN RETURN 'processing'; END IF;
  UPDATE public.trips SET scoring_status='processing',scoring_attempt_id=p_attempt_id,
    scoring_started_at=pg_catalog.clock_timestamp(),scoring_failure_code=NULL WHERE trip_id=p_trip_id;
  RETURN 'claimed';
END;
$$;
COMMIT;
