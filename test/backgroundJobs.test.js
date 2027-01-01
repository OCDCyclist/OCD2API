const assert = require('node:assert/strict');
const test = require('node:test');
const {
  backgroundJobHandlers,
  buildScheduledBackgroundJobs,
  enqueueBackgroundJob,
  enqueueDueScheduledBackgroundJobs,
  ensureScheduledBackgroundJob,
  cleanupBackgroundJobs,
  processBackgroundJobs,
  removeObsoleteScheduledBackgroundJobs,
  startBackgroundJobQueue,
} = require('../processing/backgroundJobs.ts');
const {
  enqueueWeightCumulativeRefresh,
} = require('../services/background-work-service.ts');

function createFastify({ jobs = [], enqueueId = 10 } = {}) {
  const calls = [];
  return {
    log: { error() {} },
    calls,
    pg: {
      async query(sql, values) {
        calls.push([sql, values]);
        if (sql.includes('enqueue_background_job')) {
          return { rows: [{ enqueue_background_job: enqueueId }] };
        }
        if (sql.includes('claim_background_jobs')) {
          return { rows: jobs };
        }
        return { rows: [] };
      },
    },
  };
}

test('enqueues durable jobs with typed and deduplicated payloads', async () => {
  const fastify = createFastify({ enqueueId: '10' });
  const jobId = await enqueueBackgroundJob(
    fastify,
    'ride.metrics.refresh',
    'rider:7',
    { riderId: 7 },
  );

  assert.equal(jobId, '10');
  assert.deepEqual(fastify.calls[0][1], [
    'ride.metrics.refresh',
    'rider:7',
    JSON.stringify({ riderId: 7 }),
  ]);
});

test('registers durable handlers for migrated route workflows', () => {
  assert.deepEqual(Object.keys(backgroundJobHandlers).sort(), [
    'cluster.tags.refresh',
    'cummulatives.refresh',
    'ride.metrics.refresh',
    'rider.weight.refresh',
    'strava.missing-streams.sync',
    'strava.power-curves.refresh',
    'strava.ride.batch',
    'strava.segment.efforts',
    'strava.segment.stats',
    'strava.starred-segments.sync',
  ]);
});

test('persists scheduled jobs and enqueues only due schedules', async () => {
  const fastify = createFastify();
  fastify.pg.query = async (sql, values) => {
    fastify.calls.push([sql, values]);
    if (sql.includes('enqueue_due_scheduled_background_jobs')) {
      return { rows: [{ enqueue_due_scheduled_background_jobs: '2' }] };
    }
    return { rows: [] };
  };

  await ensureScheduledBackgroundJob(fastify, {
    name: 'daily-refresh',
    jobType: 'cummulatives.refresh',
    dedupeKey: 'scheduled:daily-refresh',
    payload: { source: 'scheduler' },
    intervalMs: 30_000,
    initialDelayMs: 0,
  });

  assert.deepEqual(fastify.calls[0][1], [
    'daily-refresh',
    'cummulatives.refresh',
    'scheduled:daily-refresh',
    JSON.stringify({ source: 'scheduler' }),
    30_000,
    0,
  ]);
  assert.equal(await enqueueDueScheduledBackgroundJobs(fastify), 2);
});

test('builds independent recurring jobs for each configured rider', () => {
  const schedules = buildScheduledBackgroundJobs({
    cummulativesIntervalMs: 30_000,
    missingStreamsIntervalMs: 60_000,
    powerCurveIntervalMs: 120_000,
    automatedRiderIds: [3, 7],
  });

  assert.equal(schedules.length, 5);
  assert.deepEqual(
    schedules.filter((schedule) => schedule.payload).map((schedule) => ({
      name: schedule.name,
      riderId: schedule.payload.riderId,
    })),
    [
      { name: 'missing-streams-sync:3', riderId: 3 },
      { name: 'power-curves-refresh:3', riderId: 3 },
      { name: 'missing-streams-sync:7', riderId: 7 },
      { name: 'power-curves-refresh:7', riderId: 7 },
    ],
  );
});

test('removes configured rider schedules that are no longer active', async () => {
  const fastify = createFastify();
  fastify.pg.query = async (sql, values) => {
    fastify.calls.push([sql, values]);
    return { rows: [{ remove_obsolete_scheduled_background_jobs: '2' }] };
  };

  const removed = await removeObsoleteScheduledBackgroundJobs(fastify, [
    {
      name: 'missing-streams-sync:7',
      jobType: 'strava.missing-streams.sync',
      dedupeKey: 'rider:7',
      intervalMs: 60_000,
    },
  ]);

  assert.equal(removed, 2);
  assert.deepEqual(fastify.calls[0][1], [
    ['strava.missing-streams.sync'],
    ['missing-streams-sync:7'],
  ]);
});

test('casts scheduled job parameters to the PostgreSQL function signature', async () => {
  const fastify = createFastify();

  await ensureScheduledBackgroundJob(fastify, {
    name: 'typed-schedule',
    jobType: 'cummulatives.refresh',
    dedupeKey: 'scheduled:typed-schedule',
    intervalMs: 30_000,
  });

  assert.match(fastify.calls[0][0], /\$1::text/);
  assert.match(fastify.calls[0][0], /\$2::text/);
  assert.match(fastify.calls[0][0], /\$3::text/);
  assert.match(fastify.calls[0][0], /\$4::jsonb/);
  assert.match(fastify.calls[0][0], /\$5::bigint/);
  assert.match(fastify.calls[0][0], /\$6::bigint/);
});

test('scheduled job migration retains durable schedule state and privileges', async () => {
  const fs = require('node:fs/promises');
  const sql = await fs.readFile(
    require.resolve('../db/migrations/20270101_scheduled_background_jobs.sql'),
    'utf8',
  );

  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.scheduled_background_jobs/);
  assert.match(sql, /FOR UPDATE SKIP LOCKED/);
  assert.match(sql, /active\.status IN \('pending', 'running', 'failed'\)/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.ensure_scheduled_background_job/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.enqueue_due_scheduled_background_jobs/);
});

test('configured rider migration removes legacy riderless schedules', async () => {
  const fs = require('node:fs/promises');
  const sql = await fs.readFile(
    require.resolve('../db/migrations/20270102_configured_background_riders.sql'),
    'utf8',
  );

  assert.match(sql, /missing-streams-sync/);
  assert.match(sql, /power-curves-refresh/);
  assert.match(sql, /NOT \(payload \? 'riderId'\)/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.remove_obsolete_scheduled_background_jobs/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.remove_obsolete_scheduled_background_jobs/);
});

test('follow-up workflow enqueue failures do not fail completed writes', async () => {
  let logged = false;
  const fastify = {
    log: {
      error() {
        logged = true;
      },
    },
    pg: {
      async query() {
        throw new Error('queue unavailable');
      },
    },
  };

  assert.equal(await enqueueWeightCumulativeRefresh(fastify, 7), null);
  assert.equal(logged, true);
});

test('queue shutdown waits for an in-flight claim to finish', async () => {
  let release;
  const claimed = new Promise((resolve) => {
    release = resolve;
  });
  const fastify = {
    log: { error() {} },
    pg: {
      async query(sql) {
        if (sql.includes('claim_background_jobs')) {
          await claimed;
          return { rows: [] };
        }
        return { rows: [] };
      },
    },
  };

  const stop = startBackgroundJobQueue(fastify, {}, 60_000);
  let stopped = false;
  const stopping = stop().then(() => {
    stopped = true;
  });
  await Promise.resolve();
  assert.equal(stopped, false);
  release();
  await stopping;
  assert.equal(stopped, true);
});

test('hardening migration covers leases, pending dedupe, dead letters, and privileges', async () => {
  const fs = require('node:fs/promises');
  const sql = await fs.readFile(
    require.resolve('../db/migrations/20261227_background_jobs_hardening.sql'),
    'utf8',
  );

  assert.match(sql, /status = 'running'[\s\S]*started_at < CURRENT_TIMESTAMP - p_lease_timeout/);
  assert.match(sql, /WHERE status = 'pending'/);
  assert.match(sql, /Superseded by a newer job/);
  assert.match(sql, /newer\.created_at > job\.created_at/);
  assert.match(sql, /dead_letter/);
  assert.match(sql, /lease_token/);
  assert.match(sql, /attempt_count >= max_attempts/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.enqueue_background_job[\s\S]*FROM PUBLIC/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.enqueue_background_job[\s\S]*TO ocdcyclist/);
});

test('cleans retained jobs with configurable retention intervals', async () => {
  const fastify = createFastify();
  fastify.pg.query = async (sql, values) => {
    fastify.calls.push([sql, values]);
    return {
      rows: [{
        deleted_completed: '12',
        deleted_dead_letter: '3',
      }],
    };
  };

  const result = await cleanupBackgroundJobs(fastify, 14, 120);
  assert.deepEqual(result, { deletedCompleted: 12, deletedDeadLetter: 3 });
  assert.deepEqual(fastify.calls[0][1], ['14 days', '120 days']);
});

test('cleanup migration enforces minimum retention and restricted execution', async () => {
  const fs = require('node:fs/promises');
  const sql = await fs.readFile(
    require.resolve('../db/migrations/20261227_background_jobs_cleanup.sql'),
    'utf8',
  );

  assert.match(sql, /p_completed_retention < INTERVAL '1 hour'/);
  assert.match(sql, /status = 'completed'/);
  assert.match(sql, /status = 'dead_letter'/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.cleanup_background_jobs[\s\S]*FROM PUBLIC/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.cleanup_background_jobs[\s\S]*TO ocdcyclist/);
});

test('processes jobs and marks success or failure with retryable errors', async () => {
  const fastify = createFastify({
    jobs: [
      { job_id: 1, job_type: 'success', payload: {}, attempt_count: 1, lease_token: 'lease-1' },
      { job_id: 2, job_type: 'failure', payload: {}, attempt_count: 1, lease_token: 'lease-2' },
      { job_id: 3, job_type: 'missing', payload: {}, attempt_count: 1, lease_token: 'lease-3' },
    ],
  });

  const result = await processBackgroundJobs(fastify, {
    success: async () => {},
    failure: async () => { throw new Error('offline'); },
  });

  assert.deepEqual(result, { processed: 1, failed: 2 });
  assert.ok(fastify.calls.some(([, values]) =>
    values?.[0] === 1 && values?.[1] === 'lease-1'));
  assert.ok(fastify.calls.some(([, values]) =>
    values?.[0] === 2 && values?.[2] === 'offline'));
  assert.ok(fastify.calls.some(([, values]) =>
    values?.[0] === 3 && values?.[2].includes('No handler registered')));
});
