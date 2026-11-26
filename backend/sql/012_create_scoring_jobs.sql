BEGIN;

-- One durable job per completed trip. Only the backend can operate this queue.
CREATE TABLE public.scoring_jobs (
  trip_id UUID PRIMARY KEY REFERENCES public.trips(trip_id) ON DELETE CASCADE,
  state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','leased','done','stopped')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  available_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  lease_id UUID,
  lease_until TIMESTAMPTZ,
  failure_code TEXT,
  manual_requested_at TIMESTAMPTZ,
  CHECK ((state='leased') = (lease_id IS NOT NULL AND lease_until IS NOT NULL))
);
CREATE INDEX scoring_jobs_due_idx ON public.scoring_jobs(available_at,trip_id) WHERE state IN ('queued','leased');
ALTER TABLE public.scoring_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scoring_jobs FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.scoring_jobs TO service_role;

CREATE TABLE public.driving_score_history (
  history_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id UUID NOT NULL REFERENCES public.trips(trip_id) ON DELETE CASCADE,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reason TEXT NOT NULL CHECK (reason='explicit_version_upgrade'),
  assessment JSONB NOT NULL
);
ALTER TABLE public.driving_score_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.driving_score_history FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON public.driving_score_history TO service_role;

CREATE FUNCTION public.track_trip_scoring_job() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
  IF NEW.end_time IS NULL THEN RETURN NEW; END IF;
  IF TG_OP='INSERT' OR OLD.end_time IS NULL THEN
    INSERT INTO public.scoring_jobs(trip_id) VALUES(NEW.trip_id) ON CONFLICT DO NOTHING;
  END IF;
  IF NEW.scoring_status IN ('completed','insufficient_data') AND EXISTS(
    SELECT 1 FROM public.driving_scores WHERE trip_id=NEW.trip_id
  ) THEN
    UPDATE public.scoring_jobs SET state='done',lease_id=NULL,lease_until=NULL,failure_code=NULL
    WHERE trip_id=NEW.trip_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER trip_scoring_job AFTER INSERT OR UPDATE OF end_time,scoring_status ON public.trips
FOR EACH ROW EXECUTE FUNCTION public.track_trip_scoring_job();
REVOKE EXECUTE ON FUNCTION public.track_trip_scoring_job() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.track_trip_scoring_job() TO service_role;

-- Recover existing unscored completed trips too. Never automatically replace a result.
INSERT INTO public.scoring_jobs(trip_id)
SELECT trip_id FROM public.trips t WHERE end_time IS NOT NULL
  AND NOT EXISTS(SELECT 1 FROM public.driving_scores s WHERE s.trip_id=t.trip_id);

CREATE FUNCTION public.claim_scoring_job(p_lease_id UUID) RETURNS JSONB
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE t public.trips%ROWTYPE; j public.scoring_jobs%ROWTYPE; claim TEXT;
BEGIN
  IF p_lease_id IS NULL THEN RAISE EXCEPTION 'Lease ID required.' USING ERRCODE='22023'; END IF;
  -- Lock order is always trip then job, including manual requests and completion.
  -- Clean up at most ten terminal/exhausted rows per poll before returning work.
  FOR cleanup IN 1..10 LOOP
    SELECT tr.* INTO t FROM public.trips tr JOIN public.scoring_jobs sj USING(trip_id)
    WHERE tr.end_time IS NOT NULL AND sj.state IN ('queued','leased')
      AND sj.available_at <= pg_catalog.clock_timestamp()
      AND (sj.state='queued' OR sj.lease_until <= pg_catalog.clock_timestamp())
      AND (tr.scoring_status <> 'processing' OR tr.scoring_started_at IS NULL
        OR tr.scoring_started_at <= pg_catalog.clock_timestamp()-INTERVAL '2 minutes')
    ORDER BY sj.available_at,sj.trip_id LIMIT 1 FOR UPDATE OF tr SKIP LOCKED;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT * INTO j FROM public.scoring_jobs WHERE trip_id=t.trip_id FOR UPDATE;
    IF EXISTS(SELECT 1 FROM public.driving_scores WHERE trip_id=t.trip_id) THEN
      UPDATE public.scoring_jobs SET state='done',lease_id=NULL,lease_until=NULL WHERE trip_id=t.trip_id;
      CONTINUE;
    END IF;
    IF j.attempts>=3 OR t.scoring_status NOT IN ('pending','processing','failed') OR
      (t.scoring_status='failed' AND COALESCE(t.scoring_failure_code,'') NOT IN
        ('timeout','rate_limited','service_unavailable','storage_error')) THEN
      UPDATE public.scoring_jobs SET state='stopped',lease_id=NULL,lease_until=NULL,
        failure_code=COALESCE(t.scoring_failure_code,'service_unavailable') WHERE trip_id=t.trip_id;
      IF t.scoring_status='processing' AND t.scoring_attempt_id IS NOT DISTINCT FROM j.lease_id THEN
        PERFORM public.fail_trip_scoring(t.driver_id,t.trip_id,t.scoring_attempt_id,'service_unavailable');
      END IF;
      CONTINUE;
    END IF;
    claim := public.claim_trip_scoring(t.driver_id,t.trip_id,p_lease_id);
    IF claim <> 'claimed' THEN RETURN NULL; END IF;
    UPDATE public.scoring_jobs SET state='leased',attempts=attempts+1,lease_id=p_lease_id,
      lease_until=pg_catalog.clock_timestamp()+INTERVAL '2 minutes',failure_code=NULL WHERE trip_id=t.trip_id;
    RETURN jsonb_build_object('driver_id',t.driver_id,'trip_id',t.trip_id,'attempt_id',p_lease_id);
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE FUNCTION public.finish_scoring_job(p_trip_id UUID,p_lease_id UUID,p_failure_code TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE t public.trips%ROWTYPE; j public.scoring_jobs%ROWTYPE; code TEXT;
BEGIN
  SELECT * INTO t FROM public.trips WHERE trip_id=p_trip_id FOR UPDATE;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  SELECT * INTO j FROM public.scoring_jobs WHERE trip_id=p_trip_id FOR UPDATE;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  -- A completion trigger may already have finished this job. An old lease cannot
  -- stop or reschedule a newer attempt or a manually requested version upgrade.
  IF j.state<>'leased' OR j.lease_id IS DISTINCT FROM p_lease_id THEN RETURN FALSE; END IF;
  IF EXISTS(SELECT 1 FROM public.driving_scores WHERE trip_id=p_trip_id) THEN
    UPDATE public.scoring_jobs SET state='done',lease_id=NULL,lease_until=NULL,failure_code=NULL WHERE trip_id=p_trip_id;
    RETURN TRUE;
  END IF;
  code := CASE WHEN p_failure_code IN ('timeout','rate_limited','service_unavailable','storage_error',
    'invalid_input','invalid_response','scoring_failed') THEN p_failure_code ELSE 'scoring_failed' END;
  IF t.scoring_status='processing' AND t.scoring_attempt_id=p_lease_id THEN
    PERFORM public.fail_trip_scoring(t.driver_id,p_trip_id,p_lease_id,code);
  ELSIF t.scoring_status='processing' THEN
    UPDATE public.scoring_jobs SET state='queued',lease_id=NULL,lease_until=NULL,
      available_at=pg_catalog.clock_timestamp()+INTERVAL '2 minutes' WHERE trip_id=p_trip_id;
    RETURN TRUE;
  END IF;
  SELECT * INTO t FROM public.trips WHERE trip_id=p_trip_id;
  code := COALESCE(t.scoring_failure_code,code);
  UPDATE public.scoring_jobs SET
    state=CASE WHEN j.attempts<3 AND code IN ('timeout','rate_limited','service_unavailable','storage_error') THEN 'queued' ELSE 'stopped' END,
    available_at=pg_catalog.clock_timestamp()+CASE WHEN j.attempts=1 THEN INTERVAL '30 seconds' ELSE INTERVAL '2 minutes' END,
    lease_id=NULL,lease_until=NULL,failure_code=code WHERE trip_id=p_trip_id;
  RETURN TRUE;
END;
$$;

-- Explicit retry is limited to retryable failures. A version upgrade first
-- archives the previous result; current-version insufficient data is terminal.
CREATE FUNCTION public.request_scoring_job(p_driver_id UUID,p_trip_id UUID,p_action TEXT)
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
      AND s.details->>'rule_version'='rules-v1-proposed') THEN RETURN 'conflict'; END IF;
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

REVOKE EXECUTE ON FUNCTION public.claim_scoring_job(UUID),public.finish_scoring_job(UUID,UUID,TEXT),
  public.request_scoring_job(UUID,UUID,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_scoring_job(UUID),public.finish_scoring_job(UUID,UUID,TEXT),
  public.request_scoring_job(UUID,UUID,TEXT) TO service_role;
COMMIT;
