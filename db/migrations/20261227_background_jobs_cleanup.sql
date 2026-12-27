BEGIN;

CREATE OR REPLACE FUNCTION public.cleanup_background_jobs(
  p_completed_retention interval DEFAULT INTERVAL '30 days',
  p_dead_letter_retention interval DEFAULT INTERVAL '90 days'
)
RETURNS TABLE(deleted_completed bigint, deleted_dead_letter bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  completed_count bigint;
  dead_letter_count bigint;
BEGIN
  IF p_completed_retention < INTERVAL '1 hour'
     OR p_dead_letter_retention < INTERVAL '1 hour' THEN
    RAISE EXCEPTION 'background job retention intervals must be at least one hour';
  END IF;

  WITH deleted AS (
    DELETE FROM public.background_jobs
    WHERE status = 'completed'
      AND completed_at < CURRENT_TIMESTAMP - p_completed_retention
    RETURNING 1
  )
  SELECT COUNT(*) INTO completed_count FROM deleted;

  WITH deleted AS (
    DELETE FROM public.background_jobs
    WHERE status = 'dead_letter'
      AND completed_at < CURRENT_TIMESTAMP - p_dead_letter_retention
    RETURNING 1
  )
  SELECT COUNT(*) INTO dead_letter_count FROM deleted;

  RETURN QUERY SELECT completed_count, dead_letter_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.cleanup_background_jobs(interval, interval) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cleanup_background_jobs(interval, interval) TO ocdcyclist;

COMMIT;
