const assert = require('node:assert/strict');
const test = require('node:test');
const {
  enqueueCummulativesRefresh,
  processCummulativesQueue,
} = require('../processing/cummulativesQueue');

test('validates refresh dependencies, rider IDs, and dates before querying', async () => {
  await assert.rejects(
    enqueueCummulativesRefresh({}, 1, '2026-12-24'),
    { name: 'TypeError', message: 'Fastify PostgreSQL client is required' }
  );

  const fastify = { pg: { query: async () => assert.fail('query should not run') } };
  await assert.rejects(
    enqueueCummulativesRefresh(fastify, 0, '2026-12-24'),
    { name: 'TypeError', message: 'riderId must be a positive integer' }
  );
  await assert.rejects(
    enqueueCummulativesRefresh(fastify, 1, 'not-a-date'),
    { name: 'TypeError', message: 'date must be a valid YYYY-MM-DD or MM/DD/YYYY date' }
  );
});

test('processes an empty batch and propagates database errors', async () => {
  const fastify = {
    pg: { query: async () => ({ rows: [] }) },
  };
  assert.deepEqual(await processCummulativesQueue(fastify), { processed: 0, failed: 0 });
  await assert.rejects(
    processCummulativesQueue({ pg: { query: async () => { throw new Error('db down'); } } }),
    /db down/
  );
});
