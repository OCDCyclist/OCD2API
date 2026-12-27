BEGIN;

ALTER TABLE public.background_jobs
  ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS lease_token uuid;

ALTER TABLE public.background_jobs
  DROP CONSTRAINT IF EXISTS background_jobs_status_check;

ALTER TABLE public.background_jobs
  ADD CONSTRAINT background_jobs_status_check
  CHECK (status IN ('pending', 'running', 'completed', 'failed', 'dead_letter'));

DROP INDEX IF EXISTS public.background_jobs_active_dedupe_idx;
CREATE UNIQUE INDEX IF NOT EXISTS background_jobs_pending_dedupe_idx
  ON public.background_jobs (job_type, dedupe_key)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS background_jobs_stale_running_idx
  ON public.background_jobs (started_at, job_id)
  WHERE status = 'running';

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

  UPDATE public.background_jobs
  SET status = 'dead_letter',
      last_error = 'Superseded by a newer job',
      completed_at = CURRENT_TIMESTAMP
  WHERE job_type = trim(p_job_type)
    AND dedupe_key = trim(p_dedupe_key)
    AND status = 'failed';

  INSERT INTO public.background_jobs (job_type, dedupe_key, payload)
  VALUES (trim(p_job_type), trim(p_dedupe_key), COALESCE(p_payload, '{}'::jsonb))
  ON CONFLICT (job_type, dedupe_key)
    WHERE status = 'pending'
  DO UPDATE
    SET payload = EXCLUDED.payload,
        next_attempt_at = CURRENT_TIMESTAMP,
        last_error = NULL
  RETURNING job_id INTO result_id;

  RETURN result_id;
END;
$function$;

DROP FUNCTION IF EXISTS public.claim_background_jobs(integer);

CREATE OR REPLACE FUNCTION public.claim_background_jobs(
  p_limit integer DEFAULT 5,
  p_lease_timeout interval DEFAULT INTERVAL '10 minutes'
)
RETURNS SETOF public.background_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  RETURN QUERY
  WITH claimed AS (
    SELECT job.job_id
    FROM public.background_jobs AS job
    WHERE (
        job.status = 'pending'
        AND job.next_attempt_at <= CURRENT_TIMESTAMP
      )
      OR (
        job.status = 'failed'
        AND job.next_attempt_at <= CURRENT_TIMESTAMP
        AND NOT EXISTS (
          SELECT 1
          FROM public.background_jobs AS pending
          WHERE pending.job_type = job.job_type
            AND pending.dedupe_key = job.dedupe_key
            AND pending.status = 'pending'
        )
      )
      OR (
        job.status = 'running'
        AND job.started_at < CURRENT_TIMESTAMP - p_lease_timeout
        AND NOT EXISTS (
          SELECT 1
          FROM public.background_jobs AS newer
          WHERE newer.job_type = job.job_type
            AND newer.dedupe_key = job.dedupe_key
            AND newer.created_at > job.created_at
        )
      )
    ORDER BY job.next_attempt_at, job.created_at, job.job_id
    FOR UPDATE OF job SKIP LOCKED
    LIMIT GREATEST(COALESCE(p_limit, 5), 1)
  )
  UPDATE public.background_jobs AS job
  SET status = 'running',
      attempt_count = job.attempt_count + 1,
      started_at = CURRENT_TIMESTAMP,
      lease_token = gen_random_uuid(),
      last_error = NULL
  FROM claimed
  WHERE job.job_id = claimed.job_id
  RETURNING job.*;
END;
$function$;

CREATE OR REPLACE FUNCTION public.complete_background_job(
  p_job_id bigint,
  p_lease_token uuid,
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
  SET status = CASE
        WHEN p_error IS NULL THEN 'completed'
        WHEN attempt_count >= max_attempts THEN 'dead_letter'
        ELSE 'failed'
      END,
      last_error = p_error,
      next_attempt_at = CASE
        WHEN p_error IS NULL OR attempt_count >= max_attempts THEN next_attempt_at
        ELSE CURRENT_TIMESTAMP + LEAST(
          p_retry_delay * power(2, LEAST(attempt_count - 1, 5)),
          INTERVAL '1 hour'
        )
      END,
      completed_at = CASE
        WHEN p_error IS NULL OR attempt_count >= max_attempts THEN CURRENT_TIMESTAMP
        ELSE NULL
      END
  WHERE job_id = p_job_id
    AND lease_token = p_lease_token
    AND status = 'running';
END;
$function$;

DROP FUNCTION IF EXISTS public.complete_background_job(bigint, text, interval);

REVOKE ALL ON FUNCTION public.enqueue_background_job(text, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_background_jobs(integer, interval) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.complete_background_job(bigint, uuid, text, interval) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.enqueue_background_job(text, text, jsonb) TO ocdcyclist;
GRANT EXECUTE ON FUNCTION public.claim_background_jobs(integer, interval) TO ocdcyclist;
GRANT EXECUTE ON FUNCTION public.complete_background_job(bigint, uuid, text, interval) TO ocdcyclist;

COMMIT;
