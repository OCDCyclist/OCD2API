const assert = require('node:assert/strict');
const test = require('node:test');
const {
  enqueueCummulativesRefresh,
  normalizeCummulativesDate,
  processCummulativesQueue,
} = require('../processing/cummulativesQueue');

test('normalizes supported cumulative refresh date formats', () => {
  assert.equal(normalizeCummulativesDate('2026-12-23'), '2026-12-23');
  assert.equal(normalizeCummulativesDate('12/23/2026'), '2026-12-23');
  assert.equal(normalizeCummulativesDate('2/3/2026'), '2026-02-03');
});

test('rejects invalid dates and non-string values', () => {
  assert.equal(normalizeCummulativesDate('2026-02-30'), null);
  assert.equal(normalizeCummulativesDate('13/01/2026'), null);
  assert.equal(normalizeCummulativesDate(undefined), null);
});

test('queues a normalized date for the requested rider', async () => {
  const calls = [];
  const fastify = {
    pg: {
      query: async (...args) => calls.push(args),
    },
  };

  await enqueueCummulativesRefresh(fastify, 7, '12/23/2026');

  assert.deepEqual(calls, [[
    'SELECT public.enqueue_cummulatives_dirty($1, $2::date)',
    [7, '2026-12-23'],
  ]]);
});

test('processes completed and failed queue rows and logs failures', async () => {
  const queries = [];
  const logged = [];
  const fastify = {
    pg: {
      query: async (...args) => {
        queries.push(args);
        return {
          rows: [
            { riderid: 7, outcome: 'completed', error_message: null },
            { riderid: 8, outcome: 'failed', error_message: 'database error' },
          ],
        };
      },
    },
    log: {
      error: (...args) => logged.push(args),
    },
  };

  assert.deepEqual(await processCummulativesQueue(fastify), {
    processed: 1,
    failed: 1,
  });
  assert.deepEqual(queries, [[
    'SELECT * FROM public.process_cummulatives_queue($1)',
    [5],
  ]]);
  assert.deepEqual(logged, [[
    { riderId: 8, error: 'database error' },
    'Cummulatives refresh failed; it will be retried',
  ]]);
});
