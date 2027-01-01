BEGIN;

ALTER TABLE public.background_jobs
  ADD COLUMN IF NOT EXISTS rider_id integer,
  ADD COLUMN IF NOT EXISTS category text;

CREATE INDEX IF NOT EXISTS background_jobs_rider_active_idx
  ON public.background_jobs (rider_id, category, status)
  WHERE status IN ('pending', 'running', 'failed');

CREATE OR REPLACE FUNCTION public.set_background_job_metadata()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  rider_value text;
BEGIN
  rider_value := NEW.payload ->> 'riderId';
  NEW.rider_id := CASE
    WHEN rider_value ~ '^[0-9]+$' THEN rider_value::integer
    ELSE NULL
  END;

  NEW.category := CASE
    WHEN NEW.job_type LIKE 'strava.segment%' OR NEW.job_type = 'strava.starred-segments.sync'
      THEN 'segments'
    WHEN NEW.job_type = 'strava.ride.batch'
      THEN 'rides'
    WHEN NEW.job_type LIKE 'cluster.%'
      OR NEW.job_type IN (
        'ride.metrics.refresh',
        'cummulatives.refresh',
        'strava.missing-streams.sync',
        'strava.power-curves.refresh'
      )
      THEN 'analytics'
    WHEN NEW.job_type = 'rider.weight.refresh'
      THEN 'profile'
    ELSE 'other'
  END;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS background_jobs_set_metadata ON public.background_jobs;
CREATE TRIGGER background_jobs_set_metadata
BEFORE INSERT OR UPDATE OF job_type, payload
ON public.background_jobs
FOR EACH ROW
EXECUTE FUNCTION public.set_background_job_metadata();

CREATE OR REPLACE FUNCTION public.notify_rider_background_job_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  changed_rider integer;
BEGIN
  changed_rider := COALESCE(NEW.rider_id, OLD.rider_id);
  IF changed_rider IS NOT NULL THEN
    PERFORM pg_notify(
      'ocd_rider_job_changes',
      json_build_object('riderId', changed_rider)::text
    );
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS background_jobs_notify_rider_change ON public.background_jobs;
CREATE TRIGGER background_jobs_notify_rider_change
AFTER INSERT OR UPDATE OF status, rider_id
ON public.background_jobs
FOR EACH ROW
EXECUTE FUNCTION public.notify_rider_background_job_change();

UPDATE public.background_jobs
SET payload = payload
WHERE status IN ('pending', 'running', 'failed');

REVOKE ALL ON FUNCTION public.set_background_job_metadata() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.notify_rider_background_job_change() FROM PUBLIC;

COMMIT;
