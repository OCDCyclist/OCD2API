BEGIN;

CREATE TABLE IF NOT EXISTS public.background_jobs (
  job_id bigserial PRIMARY KEY,
  job_type text NOT NULL,
  dedupe_key text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'completed', 'failed')),
  attempt_count integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  started_at timestamptz,
  completed_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS background_jobs_active_dedupe_idx
  ON public.background_jobs (job_type, dedupe_key)
  WHERE status IN ('pending', 'running');

CREATE INDEX IF NOT EXISTS background_jobs_ready_idx
  ON public.background_jobs (next_attempt_at, created_at, job_id)
  WHERE status IN ('pending', 'failed');

REVOKE ALL ON TABLE public.background_jobs FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.enqueue_background_job(
  p_job_type text,
  p_dedupe_key text,
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  result_id bigint;
BEGIN
  IF NULLIF(trim(p_job_type), '') IS NULL OR NULLIF(trim(p_dedupe_key), '') IS NULL THEN
    RAISE EXCEPTION 'job type and dedupe key are required';
  END IF;

  INSERT INTO public.background_jobs (job_type, dedupe_key, payload)
  VALUES (trim(p_job_type), trim(p_dedupe_key), COALESCE(p_payload, '{}'::jsonb))
  ON CONFLICT (job_type, dedupe_key)
    WHERE status IN ('pending', 'running')
  DO UPDATE
    SET payload = EXCLUDED.payload,
        next_attempt_at = LEAST(
          public.background_jobs.next_attempt_at,
          CURRENT_TIMESTAMP
        ),
        last_error = NULL
  RETURNING job_id INTO result_id;

  RETURN result_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_background_jobs(p_limit integer DEFAULT 5)
RETURNS SETOF public.background_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  RETURN QUERY
  WITH claimed AS (
    SELECT job_id
    FROM public.background_jobs
    WHERE status IN ('pending', 'failed')
      AND next_attempt_at <= CURRENT_TIMESTAMP
    ORDER BY next_attempt_at, created_at, job_id
    FOR UPDATE SKIP LOCKED
    LIMIT GREATEST(COALESCE(p_limit, 5), 1)
  )
  UPDATE public.background_jobs AS job
  SET status = 'running',
      attempt_count = job.attempt_count + 1,
      started_at = CURRENT_TIMESTAMP,
      last_error = NULL
  FROM claimed
  WHERE job.job_id = claimed.job_id
  RETURNING job.*;
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_background_job(
  p_job_id bigint,
  p_error text DEFAULT NULL,
  p_retry_delay interval DEFAULT INTERVAL '30 seconds'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  UPDATE public.background_jobs
  SET status = CASE WHEN p_error IS NULL THEN 'completed' ELSE 'failed' END,
      last_error = p_error,
      next_attempt_at = CASE
        WHEN p_error IS NULL THEN next_attempt_at
        ELSE CURRENT_TIMESTAMP + LEAST(
          p_retry_delay * power(2, LEAST(attempt_count - 1, 5)),
          INTERVAL '1 hour'
        )
      END,
      completed_at = CASE WHEN p_error IS NULL THEN CURRENT_TIMESTAMP ELSE NULL END
  WHERE job_id = p_job_id
    AND status = 'running';
END;
$function$;

GRANT EXECUTE ON FUNCTION public.enqueue_background_job(text, text, jsonb)
TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_background_jobs(integer)
TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.complete_background_job(bigint, text, interval)
TO PUBLIC;

COMMIT;
