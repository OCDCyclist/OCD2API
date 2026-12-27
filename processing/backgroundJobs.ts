import type { FastifyInstance } from 'fastify';

type Job = {
  job_id: number | string;
  job_type: string;
  payload: Record<string, unknown>;
  attempt_count: number;
  lease_token: string;
};

type Handler = (fastify: FastifyInstance, payload: Record<string, unknown>) => Promise<void>;
type JobHandlers = Record<string, Handler>;

const JOB_BATCH_SIZE = 5;

async function enqueueBackgroundJob(
  fastify: FastifyInstance,
  jobType: string,
  dedupeKey: string,
  payload: Record<string, unknown>,
): Promise<string | number> {
  const { rows } = await fastify.pg.query<{ enqueue_background_job: number | string }>(
    'SELECT public.enqueue_background_job($1, $2, $3::jsonb) AS enqueue_background_job',
    [jobType, dedupeKey, JSON.stringify(payload)],
  );
  return rows[0].enqueue_background_job;
}

async function processBackgroundJobs(
  fastify: FastifyInstance,
  handlers: JobHandlers,
): Promise<{ processed: number; failed: number }> {
  const { rows: jobs } = await fastify.pg.query<Job>(
    'SELECT * FROM public.claim_background_jobs($1)',
    [JOB_BATCH_SIZE],
  );
  const result = { processed: 0, failed: 0 };

  for (const job of jobs) {
    const handler = handlers[job.job_type];
    if (!handler) {
      await fastify.pg.query(
        'SELECT public.complete_background_job($1, $2::uuid, $3)',
        [job.job_id, job.lease_token, `No handler registered for job type: ${job.job_type}`],
      );
      result.failed++;
      continue;
    }

    try {
      await handler(fastify, job.payload);
      await fastify.pg.query(
        'SELECT public.complete_background_job($1, $2::uuid, NULL)',
        [job.job_id, job.lease_token],
      );
      result.processed++;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await fastify.pg.query(
        'SELECT public.complete_background_job($1, $2::uuid, $3)',
        [job.job_id, job.lease_token, message],
      );
      fastify.log.error(
        { err: error, jobId: job.job_id, jobType: job.job_type },
        'Background job failed; it will be retried',
      );
      result.failed++;
    }
  }

  return result;
}

async function cleanupBackgroundJobs(
  fastify: FastifyInstance,
  completedRetentionDays: number,
  deadLetterRetentionDays: number,
): Promise<{ deletedCompleted: number; deletedDeadLetter: number }> {
  const { rows } = await fastify.pg.query<{
    deleted_completed: number | string;
    deleted_dead_letter: number | string;
  }>(
    'SELECT * FROM public.cleanup_background_jobs($1::interval, $2::interval)',
    [`${completedRetentionDays} days`, `${deadLetterRetentionDays} days`],
  );
  return {
    deletedCompleted: Number(rows[0]?.deleted_completed ?? 0),
    deletedDeadLetter: Number(rows[0]?.deleted_dead_letter ?? 0),
  };
}

function startBackgroundJobQueue(
  fastify: FastifyInstance,
  handlers: JobHandlers,
  intervalMs = 15_000,
  cleanupOptions: {
    intervalMs: number;
    completedRetentionDays: number;
    deadLetterRetentionDays: number;
  } = {
    intervalMs: 24 * 60 * 60 * 1000,
    completedRetentionDays: 30,
    deadLetterRetentionDays: 90,
  },
) {
  let running = false;
  let activeTick = Promise.resolve();
  let lastCleanupAt = 0;
  const tick = async () => {
    if (running) return activeTick;
    running = true;
    try {
      await processBackgroundJobs(fastify, handlers);
      const now = Date.now();
      if (now - lastCleanupAt >= cleanupOptions.intervalMs) {
        const deleted = await cleanupBackgroundJobs(
          fastify,
          cleanupOptions.completedRetentionDays,
          cleanupOptions.deadLetterRetentionDays,
        );
        lastCleanupAt = now;
        if (deleted.deletedCompleted > 0 || deleted.deletedDeadLetter > 0) {
          fastify.log.info({ ...deleted }, 'Cleaned up retained background jobs');
        }
      }
    } catch (error) {
      fastify.log.error({ err: error }, 'Background job queue poll failed');
    } finally {
      running = false;
    }
  };

  activeTick = tick();
  const timer = setInterval(() => {
    activeTick = tick();
  }, intervalMs);
  return async () => {
    clearInterval(timer);
    await activeTick;
  };
}

const backgroundJobHandlers: JobHandlers = {
  'ride.metrics.refresh': async (fastify, payload) => {
    const riderId = Number(payload.riderId);
    if (!Number.isInteger(riderId) || riderId <= 0) {
      throw new TypeError('riderId must be a positive integer');
    }
    await fastify.pg.query('CALL public.updateAllRiderMetrics($1)', [riderId]);
  },
};

module.exports = {
  backgroundJobHandlers,
  cleanupBackgroundJobs,
  enqueueBackgroundJob,
  processBackgroundJobs,
  startBackgroundJobQueue,
};
