BEGIN;

DELETE FROM public.scheduled_background_jobs
WHERE schedule_name IN ('missing-streams-sync', 'power-curves-refresh');

UPDATE public.background_jobs
SET status = 'dead_letter',
    last_error = 'Superseded by rider-specific scheduled jobs',
    completed_at = CURRENT_TIMESTAMP
WHERE job_type IN ('strava.missing-streams.sync', 'strava.power-curves.refresh')
  AND NOT (payload ? 'riderId')
  AND status IN ('pending', 'failed');

CREATE OR REPLACE FUNCTION public.remove_obsolete_scheduled_background_jobs(
  p_job_types text[],
  p_schedule_names text[]
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  deleted_count integer;
BEGIN
  DELETE FROM public.scheduled_background_jobs
  WHERE job_type = ANY (COALESCE(p_job_types, ARRAY[]::text[]))
    AND schedule_name <> ALL (COALESCE(p_schedule_names, ARRAY[]::text[]));

  GET DIAGNOSTICS deleted_count = ROW_COUNT;
  RETURN deleted_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.remove_obsolete_scheduled_background_jobs(text[], text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remove_obsolete_scheduled_background_jobs(text[], text[])
TO ocdcyclist;

COMMIT;
