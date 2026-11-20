BEGIN;

ALTER TABLE public.trips
    ADD COLUMN scoring_attempt_id UUID,
    ADD COLUMN scoring_started_at TIMESTAMPTZ,
    ADD COLUMN scoring_failure_code TEXT;

ALTER TABLE public.trips
    ADD CONSTRAINT valid_scoring_failure_code
    CHECK (
        scoring_failure_code IS NULL
        OR scoring_failure_code IN (
            'timeout',
            'rate_limited',
            'service_unavailable',
            'invalid_input',
            'invalid_response',
            'storage_error',
            'scoring_failed'
        )
    );

GRANT UPDATE (
    scoring_status,
    scoring_attempt_id,
    scoring_started_at,
    scoring_failure_code
) ON public.trips TO service_role;

COMMIT;