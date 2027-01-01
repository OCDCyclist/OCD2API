BEGIN;

CREATE TABLE IF NOT EXISTS public.scheduled_background_jobs (
  schedule_name text PRIMARY KEY,
  job_type text NOT NULL,
  dedupe_key text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  interval_ms bigint NOT NULL CHECK (interval_ms > 0),
  next_run_at timestamptz NOT NULL
);

REVOKE ALL ON TABLE public.scheduled_background_jobs FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.ensure_scheduled_background_job(
  p_schedule_name text,
  p_job_type text,
  p_dedupe_key text,
  p_payload jsonb,
  p_interval_ms bigint,
  p_initial_delay_ms bigint DEFAULT 0
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NULLIF(trim(p_schedule_name), '') IS NULL
    OR NULLIF(trim(p_job_type), '') IS NULL
    OR NULLIF(trim(p_dedupe_key), '') IS NULL
    OR p_interval_ms <= 0
    OR p_initial_delay_ms < 0
  THEN
    RAISE EXCEPTION 'scheduled job name, type, dedupe key, and intervals must be valid';
  END IF;

  INSERT INTO public.scheduled_background_jobs (
    schedule_name,
    job_type,
    dedupe_key,
    payload,
    interval_ms,
    next_run_at
  )
  VALUES (
    trim(p_schedule_name),
    trim(p_job_type),
    trim(p_dedupe_key),
    COALESCE(p_payload, '{}'::jsonb),
    p_interval_ms,
    CURRENT_TIMESTAMP + make_interval(secs => p_initial_delay_ms / 1000.0)
  )
  ON CONFLICT (schedule_name) DO UPDATE
  SET job_type = EXCLUDED.job_type,
      dedupe_key = EXCLUDED.dedupe_key,
      payload = EXCLUDED.payload,
      interval_ms = EXCLUDED.interval_ms;
END;
$function$;

CREATE OR REPLACE FUNCTION public.enqueue_due_scheduled_background_jobs()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  enqueued_count integer;
BEGIN
  WITH due AS (
    SELECT schedule_name
    FROM public.scheduled_background_jobs
    WHERE next_run_at <= CURRENT_TIMESTAMP
    ORDER BY next_run_at, schedule_name
    FOR UPDATE SKIP LOCKED
  ),
  advanced AS (
    UPDATE public.scheduled_background_jobs AS schedule
    SET next_run_at = CURRENT_TIMESTAMP
          + make_interval(secs => schedule.interval_ms / 1000.0)
    FROM due
    WHERE schedule.schedule_name = due.schedule_name
    RETURNING schedule.*
  ),
  inserted AS (
    INSERT INTO public.background_jobs (job_type, dedupe_key, payload)
    SELECT schedule.job_type, schedule.dedupe_key, schedule.payload
    FROM advanced AS schedule
    WHERE NOT EXISTS (
      SELECT 1
      FROM public.background_jobs AS active
      WHERE active.job_type = schedule.job_type
        AND active.dedupe_key = schedule.dedupe_key
        AND active.status IN ('pending', 'running', 'failed')
    )
    ON CONFLICT (job_type, dedupe_key)
      WHERE status = 'pending'
    DO NOTHING
    RETURNING 1
  )
  SELECT count(*)::integer INTO enqueued_count FROM inserted;

  RETURN enqueued_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.ensure_scheduled_background_job(text, text, text, jsonb, bigint, bigint)
FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enqueue_due_scheduled_background_jobs() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ensure_scheduled_background_job(text, text, text, jsonb, bigint, bigint)
TO ocdcyclist;
GRANT EXECUTE ON FUNCTION public.enqueue_due_scheduled_background_jobs() TO ocdcyclist;

COMMIT;
