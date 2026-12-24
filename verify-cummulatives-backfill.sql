-- Run these read-only checks in pgAdmin while connected as doadmin.

-- The initial backfill is complete when queued_riders is 0.
SELECT
  COUNT(*) AS queued_riders,
  COUNT(*) FILTER (WHERE next_attempt_at <= CURRENT_TIMESTAMP) AS ready_to_run,
  COUNT(*) FILTER (WHERE next_attempt_at > CURRENT_TIMESTAMP) AS waiting_for_retry,
  COUNT(*) FILTER (WHERE attempt_count > 0) AS riders_with_failures
FROM public.cummulatives_dirty;

-- If riders_with_failures is greater than 0, inspect the retry errors.
SELECT riderid, dirty_from, attempt_count, next_attempt_at, last_error
FROM public.cummulatives_dirty
WHERE attempt_count > 0
ORDER BY requested_at
LIMIT 20;

-- A result of 0 means all riders have a cumulative row for every expected date.
WITH rider_bounds AS (
  SELECT
    riderid,
    MIN(date::date) AS first_date,
    GREATEST(CURRENT_DATE + 3, MAX(date::date) + 3) AS end_date
  FROM public.rides
  GROUP BY riderid
)
SELECT COUNT(*) AS missing_daily_rows
FROM rider_bounds AS b
CROSS JOIN LATERAL generate_series(
  b.first_date,
  b.end_date,
  INTERVAL '1 day'
) AS d(calendar_day)
LEFT JOIN public.cummulatives AS c
  ON c.riderid = b.riderid
 AND c.ride_date = d.calendar_day::date
WHERE c.ride_date IS NULL;
