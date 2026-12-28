import type { FastifyInstance } from 'fastify';

const fs = require('node:fs');
const path = require('node:path');
const backgroundJobsPath = fs.existsSync(path.join(__dirname, '..', 'processing', 'backgroundJobs.ts'))
  ? '../processing/backgroundJobs.ts'
  : '../processing/backgroundJobs';
const { enqueueBackgroundJob } = require(backgroundJobsPath);

type JobValue = string | number | boolean | null;

async function enqueueWork(
  fastify: FastifyInstance,
  jobType: string,
  dedupeKey: string,
  payload: Record<string, JobValue>,
) {
  return enqueueBackgroundJob(fastify, jobType, dedupeKey, payload);
}

async function enqueueWorkSafely(
  fastify: FastifyInstance,
  jobType: string,
  dedupeKey: string,
  payload: Record<string, JobValue>,
) {
  try {
    return await enqueueWork(fastify, jobType, dedupeKey, payload);
  } catch (error) {
    fastify.log.error({ err: error, jobType, dedupeKey }, 'Unable to enqueue follow-up work');
    return null;
  }
}

async function enqueueWeightCumulativeRefresh(
  fastify: FastifyInstance,
  riderId: string | number,
) {
  return enqueueWorkSafely(
    fastify,
    'rider.weight.refresh',
    `rider:${Number(riderId)}:weight`,
    { riderId: Number(riderId) },
  );
}

async function enqueueClusterTagRefresh(
  fastify: FastifyInstance,
  riderId: string | number,
  clusterId: number,
) {
  return enqueueWorkSafely(
    fastify,
    'cluster.tags.refresh',
    `rider:${Number(riderId)}:cluster:${clusterId}`,
    { riderId: Number(riderId), clusterId },
  );
}

async function enqueueStravaRideBatch(
  fastify: FastifyInstance,
  riderId: string | number,
  rides: Array<{ id: number; rideid: number }>,
) {
  if (rides.length === 0) return null;
  return enqueueWorkSafely(
    fastify,
    'strava.ride.batch',
    `rider:${Number(riderId)}:strava-import`,
    {
      riderId: Number(riderId),
      rides: JSON.stringify(rides),
    },
  );
}

async function enqueueStarredSegmentSync(
  fastify: FastifyInstance,
  riderId: string | number,
) {
  return enqueueWorkSafely(
    fastify,
    'strava.starred-segments.sync',
    `rider:${Number(riderId)}:starred-segments`,
    { riderId: Number(riderId) },
  );
}

async function enqueueSegmentStatsUpdate(
  fastify: FastifyInstance,
  riderId: string | number,
  segmentId: number,
) {
  return enqueueWorkSafely(
    fastify,
    'strava.segment.stats',
    `rider:${Number(riderId)}:segment:${segmentId}`,
    { riderId: Number(riderId), segmentId },
  );
}

async function enqueueSegmentEfforts(
  fastify: FastifyInstance,
  riderId: string | number,
  segmentId: number,
) {
  return enqueueWorkSafely(
    fastify,
    'strava.segment.efforts',
    `rider:${Number(riderId)}:segment:${segmentId}:efforts`,
    { riderId: Number(riderId), segmentId },
  );
}

module.exports = {
  enqueueClusterTagRefresh,
  enqueueSegmentEfforts,
  enqueueSegmentStatsUpdate,
  enqueueStarredSegmentSync,
  enqueueStravaRideBatch,
  enqueueWeightCumulativeRefresh,
};
