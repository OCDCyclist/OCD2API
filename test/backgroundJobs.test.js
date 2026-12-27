const assert = require('node:assert/strict');
const test = require('node:test');
const {
  enqueueBackgroundJob,
  processBackgroundJobs,
} = require('../processing/backgroundJobs.ts');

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
  const fastify = createFastify();
  const jobId = await enqueueBackgroundJob(
    fastify,
    'ride.metrics.refresh',
    'rider:7',
    { riderId: 7 },
  );

  assert.equal(jobId, 10);
  assert.deepEqual(fastify.calls[0][1], [
    'ride.metrics.refresh',
    'rider:7',
    JSON.stringify({ riderId: 7 }),
  ]);
});

test('processes jobs and marks success or failure with retryable errors', async () => {
  const fastify = createFastify({
    jobs: [
      { job_id: 1, job_type: 'success', payload: {}, attempt_count: 1 },
      { job_id: 2, job_type: 'failure', payload: {}, attempt_count: 1 },
      { job_id: 3, job_type: 'missing', payload: {}, attempt_count: 1 },
    ],
  });

  const result = await processBackgroundJobs(fastify, {
    success: async () => {},
    failure: async () => { throw new Error('offline'); },
  });

  assert.deepEqual(result, { processed: 1, failed: 2 });
  assert.ok(fastify.calls.some(([, values]) =>
    values?.[0] === 1 && values.length === 1));
  assert.ok(fastify.calls.some(([, values]) =>
    values?.[0] === 2 && values?.[1] === 'offline'));
  assert.ok(fastify.calls.some(([, values]) =>
    values?.[0] === 3 && values?.[1].includes('No handler registered')));
});
