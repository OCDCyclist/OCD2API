BEGIN;

ALTER TABLE public.cummulatives
  ADD COLUMN IF NOT EXISTS hr_weighted_sum1 numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS hr_weight_seconds1 numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS power_weighted_sum1 numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS power_weight_seconds1 numeric NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.cummulatives_dirty (
  riderid integer PRIMARY KEY,
  dirty_from date NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  next_attempt_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  attempt_count integer NOT NULL DEFAULT 0,
  last_error text
);

CREATE INDEX IF NOT EXISTS cummulatives_dirty_ready_idx
  ON public.cummulatives_dirty (next_attempt_at, requested_at, riderid);

REVOKE ALL ON TABLE public.cummulatives_dirty FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.enqueue_cummulatives_dirty(
  p_riderid integer,
  p_dirty_from date
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF p_riderid IS NULL OR p_dirty_from IS NULL THEN
    RAISE EXCEPTION 'rider id and dirty date are required';
  END IF;

  INSERT INTO public.cummulatives_dirty (
    riderid,
    dirty_from,
    requested_at,
    next_attempt_at,
    attempt_count,
    last_error
  )
  VALUES (
    p_riderid,
    p_dirty_from,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP,
    0,
    NULL
  )
  ON CONFLICT (riderid) DO UPDATE
  SET dirty_from = LEAST(
        public.cummulatives_dirty.dirty_from,
        EXCLUDED.dirty_from
      ),
      requested_at = CURRENT_TIMESTAMP,
      next_attempt_at = CURRENT_TIMESTAMP,
      attempt_count = 0,
      last_error = NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION public.mark_cummulatives_dirty_from_ride()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.enqueue_cummulatives_dirty(NEW.riderid, NEW.date::date);
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    PERFORM public.enqueue_cummulatives_dirty(OLD.riderid, OLD.date::date);
    RETURN OLD;
  END IF;

  IF OLD.riderid IS DISTINCT FROM NEW.riderid
     OR OLD.date IS DISTINCT FROM NEW.date
     OR OLD.distance IS DISTINCT FROM NEW.distance
     OR OLD.elevationgain IS DISTINCT FROM NEW.elevationgain
     OR OLD.elapsedtime IS DISTINCT FROM NEW.elapsedtime
     OR OLD.hravg IS DISTINCT FROM NEW.hravg
     OR OLD.poweravg IS DISTINCT FROM NEW.poweravg
     OR OLD.tss IS DISTINCT FROM NEW.tss THEN
    PERFORM public.enqueue_cummulatives_dirty(OLD.riderid, OLD.date::date);
    PERFORM public.enqueue_cummulatives_dirty(NEW.riderid, NEW.date::date);
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS rides_cummulatives_dirty_insert_delete ON public.rides;
CREATE TRIGGER rides_cummulatives_dirty_insert_delete
AFTER INSERT OR DELETE ON public.rides
FOR EACH ROW
EXECUTE FUNCTION public.mark_cummulatives_dirty_from_ride();

DROP TRIGGER IF EXISTS rides_cummulatives_dirty_update ON public.rides;
CREATE TRIGGER rides_cummulatives_dirty_update
AFTER UPDATE OF riderid, date, distance, elevationgain, elapsedtime, hravg, poweravg, tss
ON public.rides
FOR EACH ROW
EXECUTE FUNCTION public.mark_cummulatives_dirty_from_ride();

CREATE OR REPLACE FUNCTION public.enqueue_daily_cummulatives()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  queued_count integer;
BEGIN
  INSERT INTO public.cummulatives_dirty (riderid, dirty_from)
  SELECT r.riderid, CURRENT_DATE
  FROM (SELECT DISTINCT riderid FROM public.rides) AS r
  ON CONFLICT (riderid) DO UPDATE
  SET dirty_from = LEAST(
        public.cummulatives_dirty.dirty_from,
        EXCLUDED.dirty_from
      ),
      requested_at = CURRENT_TIMESTAMP,
      next_attempt_at = CURRENT_TIMESTAMP,
      attempt_count = 0,
      last_error = NULL
  WHERE public.cummulatives_dirty.dirty_from > EXCLUDED.dirty_from;

  GET DIAGNOSTICS queued_count = ROW_COUNT;
  RETURN queued_count;
END;
$function$;

CREATE OR REPLACE PROCEDURE public.refresh_cummulatives(
  IN p_riderid integer,
  IN p_dirty_from date
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $procedure$
DECLARE
  first_ride_date date;
  last_ride_date date;
  end_date date;
  first_missing_date date;
  refresh_from date;
  window_from date;
BEGIN
  IF p_riderid IS NULL OR p_dirty_from IS NULL THEN
    RAISE EXCEPTION 'rider id and dirty date are required';
  END IF;

  PERFORM pg_advisory_xact_lock(61001, p_riderid);

  SELECT MIN(r.date::date), MAX(r.date::date)
  INTO first_ride_date, last_ride_date
  FROM public.rides AS r
  WHERE r.riderid = p_riderid;

  IF first_ride_date IS NULL THEN
    DELETE FROM public.cummulatives
    WHERE riderid = p_riderid;
    RETURN;
  END IF;

  end_date := GREATEST(CURRENT_DATE + 3, last_ride_date + 3);

  SELECT MIN(days.calendar_date::date)
  INTO first_missing_date
  FROM generate_series(
         first_ride_date,
         end_date,
         INTERVAL '1 day'
       ) AS days(calendar_date)
  LEFT JOIN public.cummulatives AS c
    ON c.riderid = p_riderid
   AND c.ride_date = days.calendar_date::date
  WHERE c.ride_date IS NULL;

  refresh_from := GREATEST(
    first_ride_date,
    LEAST(
      p_dirty_from,
      COALESCE(first_missing_date, end_date + 1),
      end_date
    )
  );
  window_from := GREATEST(first_ride_date, refresh_from - 364);

  DELETE FROM public.cummulatives
  WHERE riderid = p_riderid
    AND (ride_date < first_ride_date OR ride_date > end_date);

  INSERT INTO public.cummulatives (riderid, ride_date)
  SELECT p_riderid, days.calendar_date::date
  FROM generate_series(
         first_ride_date,
         end_date,
         INTERVAL '1 day'
       ) AS days(calendar_date)
  ON CONFLICT (riderid, ride_date) DO NOTHING;

  WITH calendar AS (
    SELECT days.calendar_date::date AS ride_date
    FROM generate_series(
           refresh_from,
           end_date,
           INTERVAL '1 day'
         ) AS days(calendar_date)
  ),
  daily AS (
    -- Elapsed seconds weight ride-level HR/power averages; zero means unavailable.
    SELECT
      r.date::date AS ride_date,
      ROUND(SUM(r.distance), 1) AS distance,
      ROUND(SUM(r.elevationgain), 0) AS elevationgain,
      ROUND(SUM(r.elapsedtime) / 3600.0, 2) AS elapsedtime_hours,
      SUM(r.hravg::numeric * r.elapsedtime) FILTER (
        WHERE r.hravg IS NOT NULL AND r.hravg <> 0 AND r.elapsedtime > 0
      ) AS hr_weighted_sum,
      SUM(r.elapsedtime) FILTER (
        WHERE r.hravg IS NOT NULL AND r.hravg <> 0 AND r.elapsedtime > 0
      ) AS hr_weight_seconds,
      SUM(r.poweravg::numeric * r.elapsedtime) FILTER (
        WHERE r.poweravg IS NOT NULL AND r.poweravg <> 0 AND r.elapsedtime > 0
      ) AS power_weighted_sum,
      SUM(r.elapsedtime) FILTER (
        WHERE r.poweravg IS NOT NULL AND r.poweravg <> 0 AND r.elapsedtime > 0
      ) AS power_weight_seconds,
      COALESCE(SUM(r.tss), 0) AS total_tss
    FROM public.rides AS r
    WHERE r.riderid = p_riderid
      AND r.date >= refresh_from::timestamp
      AND r.date < (end_date + 1)::timestamp
    GROUP BY r.date::date
  )
  UPDATE public.cummulatives AS c
  SET
    moving_total_distance1 = COALESCE(d.distance, 0),
    moving_total_elevationgain1 = COALESCE(d.elevationgain, 0),
    moving_total_elapsedtime1 = COALESCE(d.elapsedtime_hours, 0),
    moving_hr_average1 = COALESCE(
      ROUND(d.hr_weighted_sum / NULLIF(d.hr_weight_seconds, 0), 0),
      0
    ),
    moving_power_average1 = COALESCE(
      ROUND(d.power_weighted_sum / NULLIF(d.power_weight_seconds, 0), 0),
      0
    ),
    hr_weighted_sum1 = COALESCE(d.hr_weighted_sum, 0),
    hr_weight_seconds1 = COALESCE(d.hr_weight_seconds, 0),
    power_weighted_sum1 = COALESCE(d.power_weighted_sum, 0),
    power_weight_seconds1 = COALESCE(d.power_weight_seconds, 0),
    total_tss = COALESCE(d.total_tss, 0),
    insertdttm = CURRENT_TIMESTAMP
  FROM calendar AS day
  LEFT JOIN daily AS d USING (ride_date)
  WHERE c.riderid = p_riderid
    AND c.ride_date = day.ride_date;

  WITH prefix AS (
    SELECT
      COALESCE(SUM(c.moving_total_distance1), 0) AS distance,
      COALESCE(SUM(c.moving_total_elevationgain1), 0) AS elevationgain,
      COALESCE(SUM(c.moving_total_elapsedtime1), 0) AS elapsedtime,
      COALESCE(SUM(c.hr_weighted_sum1), 0) AS hr_weighted_sum,
      COALESCE(SUM(c.hr_weight_seconds1), 0) AS hr_weight_seconds,
      COALESCE(SUM(c.power_weighted_sum1), 0) AS power_weighted_sum,
      COALESCE(SUM(c.power_weight_seconds1), 0) AS power_weight_seconds
    FROM public.cummulatives AS c
    WHERE c.riderid = p_riderid
      AND c.ride_date < window_from
  ),
  windowed AS (
    SELECT
      c.ride_date,
      ROUND(SUM(c.moving_total_distance1) OVER w7, 1) AS distance7,
      SUM(c.moving_total_elevationgain1) OVER w7 AS elevationgain7,
      ROUND(SUM(c.moving_total_elapsedtime1) OVER w7, 0) AS elapsedtime7,
      COALESCE(ROUND(
        SUM(c.hr_weighted_sum1) OVER w7
        / NULLIF(SUM(c.hr_weight_seconds1) OVER w7, 0),
        0
      ), 0) AS hr_average7,
      COALESCE(ROUND(
        SUM(c.power_weighted_sum1) OVER w7
        / NULLIF(SUM(c.power_weight_seconds1) OVER w7, 0),
        0
      ), 0) AS power_average7,

      ROUND(SUM(c.moving_total_distance1) OVER w30, 1) AS distance30,
      SUM(c.moving_total_elevationgain1) OVER w30 AS elevationgain30,
      ROUND(SUM(c.moving_total_elapsedtime1) OVER w30, 0) AS elapsedtime30,
      COALESCE(ROUND(
        SUM(c.hr_weighted_sum1) OVER w30
        / NULLIF(SUM(c.hr_weight_seconds1) OVER w30, 0),
        0
      ), 0) AS hr_average30,
      COALESCE(ROUND(
        SUM(c.power_weighted_sum1) OVER w30
        / NULLIF(SUM(c.power_weight_seconds1) OVER w30, 0),
        0
      ), 0) AS power_average30,

      ROUND(SUM(c.moving_total_distance1) OVER w365, 1) AS distance365,
      SUM(c.moving_total_elevationgain1) OVER w365 AS elevationgain365,
      ROUND(SUM(c.moving_total_elapsedtime1) OVER w365, 0) AS elapsedtime365,
      COALESCE(ROUND(
        SUM(c.hr_weighted_sum1) OVER w365
        / NULLIF(SUM(c.hr_weight_seconds1) OVER w365, 0),
        0
      ), 0) AS hr_average365,
      COALESCE(ROUND(
        SUM(c.power_weighted_sum1) OVER w365
        / NULLIF(SUM(c.power_weight_seconds1) OVER w365, 0),
        0
      ), 0) AS power_average365,

      p.distance
        + SUM(c.moving_total_distance1) OVER wAll AS distance_alltime,
      p.elevationgain
        + SUM(c.moving_total_elevationgain1) OVER wAll AS elevationgain_alltime,
      ROUND(p.elapsedtime
        + SUM(c.moving_total_elapsedtime1) OVER wAll, 0) AS elapsedtime_alltime,
      COALESCE(ROUND(
        (p.hr_weighted_sum + SUM(c.hr_weighted_sum1) OVER wAll)
        / NULLIF(p.hr_weight_seconds + SUM(c.hr_weight_seconds1) OVER wAll, 0),
        0
      ), 0) AS hr_average_alltime,
      COALESCE(ROUND(
        (p.power_weighted_sum + SUM(c.power_weighted_sum1) OVER wAll)
        / NULLIF(p.power_weight_seconds + SUM(c.power_weight_seconds1) OVER wAll, 0),
        0
      ), 0) AS power_average_alltime,

      ROUND(SUM(c.total_tss) OVER w7 / 7.0, 0) AS fatigue,
      ROUND(SUM(c.total_tss) OVER w42 / 42.0, 0) AS fitness,
      ROUND(
        SUM(c.total_tss) OVER w42 / 42.0
        - SUM(c.total_tss) OVER w7 / 7.0,
        0
      ) AS form,
      ROUND(SUM(c.total_tss) OVER w30 / 30.0, 0) AS tss30
    FROM public.cummulatives AS c
    CROSS JOIN prefix AS p
    WHERE c.riderid = p_riderid
      AND c.ride_date BETWEEN window_from AND end_date
    WINDOW
      w7 AS (ORDER BY c.ride_date ROWS BETWEEN 6 PRECEDING AND CURRENT ROW),
      w30 AS (ORDER BY c.ride_date ROWS BETWEEN 29 PRECEDING AND CURRENT ROW),
      w42 AS (ORDER BY c.ride_date ROWS BETWEEN 41 PRECEDING AND CURRENT ROW),
      w365 AS (ORDER BY c.ride_date ROWS BETWEEN 364 PRECEDING AND CURRENT ROW),
      wAll AS (ORDER BY c.ride_date ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
  )
  UPDATE public.cummulatives AS c
  SET
    moving_total_distance7 = w.distance7,
    moving_total_elevationgain7 = w.elevationgain7,
    moving_total_elapsedtime7 = w.elapsedtime7,
    moving_hr_average7 = w.hr_average7,
    moving_power_average7 = w.power_average7,
    moving_total_distance30 = w.distance30,
    moving_total_elevationgain30 = w.elevationgain30,
    moving_total_elapsedtime30 = w.elapsedtime30,
    moving_hr_average30 = w.hr_average30,
    moving_power_average30 = w.power_average30,
    moving_total_distance365 = w.distance365,
    moving_total_elevationgain365 = w.elevationgain365,
    moving_total_elapsedtime365 = w.elapsedtime365,
    moving_hr_average365 = w.hr_average365,
    moving_power_average365 = w.power_average365,
    moving_total_distancealltime = w.distance_alltime,
    moving_total_elevationgainalltime = w.elevationgain_alltime,
    moving_total_elapsedtimealltime = w.elapsedtime_alltime,
    moving_hr_averagealltime = w.hr_average_alltime,
    moving_power_averagealltime = w.power_average_alltime,
    fatigue = w.fatigue,
    fitness = w.fitness,
    form = w.form,
    tss30 = w.tss30,
    insertdttm = CURRENT_TIMESTAMP
  FROM windowed AS w
  WHERE c.riderid = p_riderid
    AND c.ride_date = w.ride_date
    AND c.ride_date >= refresh_from;

  WITH streak_groups AS (
    SELECT
      c.ride_date,
      c.moving_total_distance1,
      c.moving_total_distance7,
      SUM(CASE WHEN c.moving_total_distance1 <= 0 THEN 1 ELSE 0 END)
        OVER (ORDER BY c.ride_date) AS distance_group,
      SUM(CASE WHEN c.moving_total_distance7 <= 200 THEN 1 ELSE 0 END)
        OVER (ORDER BY c.ride_date) AS seven_day_group
    FROM public.cummulatives AS c
    WHERE c.riderid = p_riderid
  ),
  streak_values AS (
    SELECT
      g.ride_date,
      CASE WHEN g.moving_total_distance1 > 0 THEN
        COUNT(*) FILTER (WHERE g.moving_total_distance1 > 0)
          OVER (PARTITION BY g.distance_group ORDER BY g.ride_date)
      ELSE 0 END AS runconsecutivedays,
      CASE WHEN g.moving_total_distance7 > 200 THEN
        COUNT(*) FILTER (WHERE g.moving_total_distance7 > 200)
          OVER (PARTITION BY g.seven_day_group ORDER BY g.ride_date)
      ELSE 0 END AS run7days200
    FROM streak_groups AS g
  )
  UPDATE public.cummulatives AS c
  SET
    runconsecutivedays = s.runconsecutivedays,
    run7days200 = s.run7days200,
    insertdttm = CURRENT_TIMESTAMP
  FROM streak_values AS s
  WHERE c.riderid = p_riderid
    AND c.ride_date = s.ride_date
    AND c.ride_date >= refresh_from;
END;
$procedure$;

CREATE OR REPLACE FUNCTION public.process_cummulatives_queue(
  p_batch_size integer DEFAULT 5
)
RETURNS TABLE(riderid integer, outcome text, error_message text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  job record;
BEGIN
  IF p_batch_size IS NULL OR p_batch_size < 1 OR p_batch_size > 10 THEN
    RAISE EXCEPTION 'batch size must be between 1 and 10';
  END IF;

  FOR job IN
    SELECT q.riderid, q.dirty_from, q.attempt_count
    FROM public.cummulatives_dirty AS q
    WHERE q.next_attempt_at <= CURRENT_TIMESTAMP
    ORDER BY q.next_attempt_at, q.requested_at, q.riderid
    LIMIT p_batch_size
    FOR UPDATE SKIP LOCKED
  LOOP
    BEGIN
      CALL public.refresh_cummulatives(job.riderid, job.dirty_from);
      DELETE FROM public.cummulatives_dirty AS q
      WHERE q.riderid = job.riderid;

      riderid := job.riderid;
      outcome := 'completed';
      error_message := NULL;
      RETURN NEXT;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS error_message = MESSAGE_TEXT;

      UPDATE public.cummulatives_dirty AS q
      SET
        attempt_count = q.attempt_count + 1,
        last_error = LEFT(error_message, 2000),
        next_attempt_at = CURRENT_TIMESTAMP
          + make_interval(secs => LEAST(3600, 30 * (q.attempt_count + 1)))
      WHERE q.riderid = job.riderid;

      riderid := job.riderid;
      outcome := 'failed';
      RETURN NEXT;
    END;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.enqueue_cummulatives_dirty(integer, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.enqueue_daily_cummulatives() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.process_cummulatives_queue(integer) FROM PUBLIC;
REVOKE ALL ON PROCEDURE public.refresh_cummulatives(integer, date) FROM PUBLIC;

-- Grant queue access to the API role (OCD_DB_USER); this is also valid in pgAdmin.
GRANT EXECUTE ON FUNCTION public.enqueue_cummulatives_dirty(integer, date) TO ocdcyclist;
GRANT EXECUTE ON FUNCTION public.enqueue_daily_cummulatives() TO ocdcyclist;
GRANT EXECUTE ON FUNCTION public.process_cummulatives_queue(integer) TO ocdcyclist;

INSERT INTO public.cummulatives_dirty (riderid, dirty_from)
SELECT existing.riderid, MIN(existing.dirty_from)
FROM (
  SELECT r.riderid, r.date::date AS dirty_from
  FROM public.rides AS r
  UNION ALL
  SELECT c.riderid, c.ride_date AS dirty_from
  FROM public.cummulatives AS c
) AS existing
GROUP BY existing.riderid
ON CONFLICT (riderid) DO UPDATE
SET
  dirty_from = LEAST(public.cummulatives_dirty.dirty_from, EXCLUDED.dirty_from),
  requested_at = CURRENT_TIMESTAMP,
  next_attempt_at = CURRENT_TIMESTAMP,
  attempt_count = 0,
  last_error = NULL;

COMMIT;
