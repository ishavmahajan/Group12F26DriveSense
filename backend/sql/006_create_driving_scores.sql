BEGIN;

-- One current score per saved trip.
CREATE TABLE public.driving_scores (
    trip_id UUID PRIMARY KEY
        REFERENCES public.trips(trip_id) ON DELETE CASCADE,

    value NUMERIC NOT NULL,
    source TEXT NOT NULL,
    scored_at TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT valid_driving_score
        CHECK (value BETWEEN 0 AND 100),

    CONSTRAINT valid_driving_score_source
        CHECK (source IN ('mock', 'external'))
);

-- Scores are accessed through our authenticated backend.
ALTER TABLE public.driving_scores ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.driving_scores
    FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE
    ON TABLE public.driving_scores
    TO service_role;

COMMIT;