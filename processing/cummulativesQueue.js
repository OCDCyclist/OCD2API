const QUEUE_BATCH_SIZE = 5;

function normalizeCummulativesDate(value) {
  if (typeof value !== 'string') {
    return null;
  }

  let year;
  let month;
  let day;
  let match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);

  if (match) {
    [, year, month, day] = match;
  } else {
    match = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!match) {
      return null;
    }
    [, month, day, year] = match;
  }

  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (
    date.getUTCFullYear() !== Number(year) ||
    date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day)
  ) {
    return null;
  }

  return date.toISOString().slice(0, 10);
}

function validateFastify(fastify) {
  if (!fastify?.pg?.query) {
    throw new TypeError('Fastify PostgreSQL client is required');
  }
}

async function enqueueCummulativesRefresh(fastify, riderId, date) {
  validateFastify(fastify);
  if (!Number.isInteger(riderId) || riderId <= 0) {
    throw new TypeError('riderId must be a positive integer');
  }
  const normalizedDate = normalizeCummulativesDate(date);
  if (!normalizedDate) {
    throw new TypeError('date must be a valid YYYY-MM-DD or MM/DD/YYYY date');
  }

  await fastify.pg.query(
    'SELECT public.enqueue_cummulatives_dirty($1, $2::date)',
    [riderId, normalizedDate]
  );
}

async function enqueueDailyCummulatives(fastify) {
  validateFastify(fastify);
  const { rows } = await fastify.pg.query(
    'SELECT public.enqueue_daily_cummulatives() AS queued_count'
  );
  return Number(rows[0]?.queued_count ?? 0);
}

async function processCummulativesQueue(fastify) {
  validateFastify(fastify);
  const { rows } = await fastify.pg.query(
    'SELECT * FROM public.process_cummulatives_queue($1)',
    [QUEUE_BATCH_SIZE]
  );

  const result = { processed: 0, failed: 0 };
  for (const row of rows) {
    if (row.outcome === 'completed') {
      result.processed++;
    } else {
      result.failed++;
      fastify.log?.error(
        { riderId: row.riderid, error: row.error_message },
        'Cummulatives refresh failed; it will be retried'
      );
    }
  }

  return result;
}

function startCummulativesQueue(fastify) {
  let currentDate;
  let running = false;

  const tick = async () => {
    if (running) {
      return;
    }

    running = true;
    try {
      const result = await fastify.pg.query(
        'SELECT CURRENT_DATE::text AS current_date'
      );
      const today = result.rows[0]?.current_date;

      if (today && today !== currentDate) {
        const queued = await enqueueDailyCummulatives(fastify);
        currentDate = today;
        if (queued > 0) {
          fastify.log.info({ queued, date: today }, 'Queued daily cummulatives refresh');
        }
      }

      await processCummulativesQueue(fastify);
    } catch (error) {
      fastify.log.error({ err: error }, 'Cummulatives queue poll failed');
    } finally {
      running = false;
    }
  };

  void tick();
  const timer = setInterval(() => void tick(), 30_000);
  return () => clearInterval(timer);
}

module.exports = {
  enqueueCummulativesRefresh,
  normalizeCummulativesDate,
  processCummulativesQueue,
  startCummulativesQueue,
};
