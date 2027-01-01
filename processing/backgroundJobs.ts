import type { FastifyInstance } from 'fastify';
const { updateMissingStreams, updatePowerCurve } = require('./automatedChecks');
const {
  enqueueDailyCummulatives,
  processCummulativesQueue,
} = require('./cummulativesQueue');

const {
  getStravaCredentials,
  getStravaTokens,
  isStravaTokenExpired,
  refreshStravaToken,
} = require('../db/stravaAdmin');
const {
  getStravaActivityById,
  getStravaActivityStreamsById,
  getStravaSegmentById,
  getStravaSegmentEffortsForRider,
  getStravaStarredSegments,
} = require('../db/stravaRideData');
const {
  getActiveCentroid,
} = require('../db/repository')('clusters');
const {
  calculateRideBoundingBoxForRideId,
} = require('../db/repository')('calculations');
const {
  getFirstSegmentEffortDate,
  processRideSegments,
  processSegmentEfforts,
  updateSegmentStats,
  updateStarredSegments,
} = require('../db/repository')('segments');
const { processRideStreams } = require('../db/repository')('rides');
const { clusterRides } = require('../utility/clustering');
const { watchForBucketItems } = require('./watchForBucketItems');

type Job = {
  job_id: number | string;
  job_type: string;
  payload: Record<string, unknown>;
  attempt_count: number;
  lease_token: string;
};

type Handler = (fastify: FastifyInstance, payload: Record<string, unknown>) => Promise<void>;
type JobHandlers = Record<string, Handler>;
type ScheduledJob = {
  name: string;
  jobType: string;
  dedupeKey: string;
  payload?: Record<string, unknown>;
  intervalMs: number;
  initialDelayMs?: number;
};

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

async function ensureScheduledBackgroundJob(
  fastify: FastifyInstance,
  schedule: ScheduledJob,
): Promise<void> {
  await fastify.pg.query(
    'SELECT public.ensure_scheduled_background_job($1::text, $2::text, $3::text, $4::jsonb, $5::bigint, $6::bigint)',
    [
      schedule.name,
      schedule.jobType,
      schedule.dedupeKey,
      JSON.stringify(schedule.payload ?? {}),
      schedule.intervalMs,
      schedule.initialDelayMs ?? schedule.intervalMs,
    ],
  );
}

async function enqueueDueScheduledBackgroundJobs(
  fastify: FastifyInstance,
): Promise<number> {
  const { rows } = await fastify.pg.query<{ enqueue_due_scheduled_background_jobs: number | string }>(
    'SELECT public.enqueue_due_scheduled_background_jobs() AS enqueue_due_scheduled_background_jobs',
  );
  return Number(rows[0]?.enqueue_due_scheduled_background_jobs ?? 0);
}

async function removeObsoleteScheduledBackgroundJobs(
  fastify: FastifyInstance,
  schedules: ScheduledJob[],
): Promise<number> {
  const { rows } = await fastify.pg.query<{
    remove_obsolete_scheduled_background_jobs: number | string;
  }>(
    'SELECT public.remove_obsolete_scheduled_background_jobs($1::text[], $2::text[]) AS remove_obsolete_scheduled_background_jobs',
    [
      [...new Set(schedules.map((schedule) => schedule.jobType))],
      schedules.map((schedule) => schedule.name),
    ],
  );
  return Number(rows[0]?.remove_obsolete_scheduled_background_jobs ?? 0);
}

function buildScheduledBackgroundJobs(options: {
  cummulativesIntervalMs: number;
  missingStreamsIntervalMs: number;
  powerCurveIntervalMs: number;
  automatedRiderIds: number[];
}): ScheduledJob[] {
  return [
    {
      name: 'cummulatives-refresh',
      jobType: 'cummulatives.refresh',
      dedupeKey: 'scheduled:cummulatives-refresh',
      intervalMs: options.cummulativesIntervalMs,
      initialDelayMs: 0,
    },
    ...options.automatedRiderIds.flatMap((riderId) => [
      {
        name: `missing-streams-sync:${riderId}`,
        jobType: 'strava.missing-streams.sync',
        dedupeKey: `scheduled:missing-streams-sync:rider:${riderId}`,
        payload: { riderId },
        intervalMs: options.missingStreamsIntervalMs,
      },
      {
        name: `power-curves-refresh:${riderId}`,
        jobType: 'strava.power-curves.refresh',
        dedupeKey: `scheduled:power-curves-refresh:rider:${riderId}`,
        payload: { riderId },
        intervalMs: options.powerCurveIntervalMs,
      },
    ]),
  ];
}

async function refreshedTokens(fastify: FastifyInstance, riderId: number) {
  const credentials = await getStravaCredentials(fastify);
  const tokens = await getStravaTokens(fastify, riderId);
  if (isStravaTokenExpired(tokens)) {
    tokens.accesstoken = await refreshStravaToken(
      fastify,
      riderId,
      tokens.refreshtoken,
      credentials.clientid,
      credentials.clientsecret,
    );
  }
  return tokens;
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
  schedules: ScheduledJob[] = [],
) {
  let running = false;
  let activeTick = Promise.resolve();
  let lastCleanupAt = 0;
  let schedulesReady = false;
  const tick = async () => {
    if (running) return activeTick;
    running = true;
    try {
      if (!schedulesReady) {
        for (const schedule of schedules) {
          await ensureScheduledBackgroundJob(fastify, schedule);
        }
        if (schedules.length > 0) {
          await removeObsoleteScheduledBackgroundJobs(fastify, schedules);
        }
        schedulesReady = true;
      }
      await enqueueDueScheduledBackgroundJobs(fastify);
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
      const databaseError = error as { code?: string; message?: string };
      if (
        databaseError.code === '42883'
        && databaseError.message?.includes('ensure_scheduled_background_job')
      ) {
        fastify.log.error(
          { err: error },
          'Scheduled job migration is unavailable; apply 20270101_scheduled_background_jobs.sql',
        );
      } else {
        fastify.log.error({ err: error }, 'Background job queue poll failed');
      }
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
  'cummulatives.refresh': async (fastify) => {
    const queued = await enqueueDailyCummulatives(fastify);
    if (queued > 0) {
      fastify.log.info({ queued }, 'Queued daily cummulatives refresh');
    }
    await processCummulativesQueue(fastify);
  },
  'strava.missing-streams.sync': async (fastify, payload) => {
    await updateMissingStreams(fastify, Number(payload.riderId));
  },
  'strava.power-curves.refresh': async (fastify, payload) => {
    await updatePowerCurve(fastify, Number(payload.riderId));
  },
  'rider.weight.refresh': async (fastify, payload) => {
    const riderId = Number(payload.riderId);
    if (!Number.isInteger(riderId) || riderId <= 0) {
      throw new TypeError('riderId must be a positive integer');
    }
    await fastify.pg.query('CALL public.update_riderweight_avg($1)', [riderId]);
  },
  'cluster.tags.refresh': async (fastify, payload) => {
    const riderId = Number(payload.riderId);
    const clusterId = Number(payload.clusterId);
    if (!Number.isInteger(riderId) || riderId <= 0 || !Number.isInteger(clusterId)) {
      throw new TypeError('riderId and clusterId must be valid integers');
    }
    await fastify.pg.query('CALL update_ride_clusters_with_tags($1,$2)', [riderId, clusterId]);
  },
  'strava.ride.batch': async (fastify, payload) => {
    const riderId = Number(payload.riderId);
    const rides = JSON.parse(String(payload.rides ?? '[]')) as Array<{ id: number; rideid: number }>;
    if (!Number.isInteger(riderId) || riderId <= 0 || !Array.isArray(rides)) {
      throw new TypeError('Invalid Strava ride batch payload');
    }
    const tokens = await refreshedTokens(fastify, riderId);
    for (const ride of rides) {
      const detail = await getStravaActivityById(tokens.accesstoken, ride.id);
      await processRideSegments(fastify, riderId, detail, tokens);
      const streams = await getStravaActivityStreamsById(tokens.accesstoken, ride.id);
      await processRideStreams(fastify, riderId, ride.rideid, ride.id, streams);
      await calculateRideBoundingBoxForRideId(fastify, riderId, ride.rideid);
    }
    await fastify.pg.query('CALL public.updateAllRiderMetrics($1)', [riderId]);
    const clusterId = await getActiveCentroid(fastify, riderId);
    if (clusterId !== null) {
      await clusterRides(fastify, riderId, clusterId);
      await fastify.pg.query(
        'CALL update_ride_clusters_with_tags($1,$2)',
        [riderId, clusterId],
      );
    }
    await watchForBucketItems(fastify);
  },
  'strava.starred-segments.sync': async (fastify, payload) => {
    const riderId = Number(payload.riderId);
    const tokens = await refreshedTokens(fastify, riderId);
    const segments = await getStravaStarredSegments(tokens.accesstoken);
    await updateStarredSegments(fastify, riderId, segments, tokens);
  },
  'strava.segment.stats': async (fastify, payload) => {
    const riderId = Number(payload.riderId);
    const segmentId = Number(payload.segmentId);
    const tokens = await refreshedTokens(fastify, riderId);
    const segment = await getStravaSegmentById(tokens.accesstoken, segmentId);
    await updateSegmentStats(fastify, riderId, segment);
  },
  'strava.segment.efforts': async (fastify, payload) => {
    const riderId = Number(payload.riderId);
    const segmentId = Number(payload.segmentId);
    const tokens = await refreshedTokens(fastify, riderId);
    const earliestDate = await getFirstSegmentEffortDate(fastify, riderId, segmentId);
    const efforts = await getStravaSegmentEffortsForRider(
      tokens.accesstoken,
      segmentId,
      riderId,
      earliestDate,
    );
    await processSegmentEfforts(fastify, riderId, efforts);
  },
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
  buildScheduledBackgroundJobs,
  cleanupBackgroundJobs,
  enqueueBackgroundJob,
  enqueueDueScheduledBackgroundJobs,
  ensureScheduledBackgroundJob,
  processBackgroundJobs,
  removeObsoleteScheduledBackgroundJobs,
  startBackgroundJobQueue,
};
