const assert = require('node:assert/strict');
const test = require('node:test');
const {
  enqueueCummulativesRefresh,
  processCummulativesQueue,
  startCummulativesQueue,
} = require('../processing/cummulativesQueue');

const flushPromises = () => new Promise((resolve) => setImmediate(resolve));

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

test('queues once per date, retries after polling errors, and clears the interval', async (t) => {
  const originalSetInterval = global.setInterval;
  const originalClearInterval = global.clearInterval;
  let poll;
  const cleared = [];
  const errors = [];
  const info = [];
  let currentDate = '2026-12-24';
  let failFirstDateQuery = true;
  let dailyQueueCalls = 0;

  global.setInterval = (callback, milliseconds) => {
    assert.equal(milliseconds, 30_000);
    poll = callback;
    return 123;
  };
  global.clearInterval = (timer) => cleared.push(timer);

  t.after(() => {
    global.setInterval = originalSetInterval;
    global.clearInterval = originalClearInterval;
  });

  const fastify = {
    pg: {
      query: async (sql) => {
        if (sql.includes('CURRENT_DATE')) {
          if (failFirstDateQuery) {
            failFirstDateQuery = false;
            throw new Error('temporary database error');
          }
          return { rows: [{ current_date: currentDate }] };
        }
        if (sql.includes('enqueue_daily_cummulatives')) {
          dailyQueueCalls++;
          return { rows: [{ queued_count: '2' }] };
        }
        return { rows: [] };
      },
    },
    log: {
      error: (...args) => errors.push(args),
      info: (...args) => info.push(args),
    },
  };

  const stop = startCummulativesQueue(fastify);
  await flushPromises();
  assert.equal(errors.length, 1);

  poll();
  await flushPromises();
  assert.equal(dailyQueueCalls, 1);
  assert.equal(info.length, 1);

  poll();
  await flushPromises();
  assert.equal(dailyQueueCalls, 1);

  currentDate = '2026-12-25';
  poll();
  await flushPromises();
  assert.equal(dailyQueueCalls, 2);
  assert.equal(info.length, 2);

  stop();
  assert.deepEqual(cleared, [123]);
});

test('does not overlap queue ticks while a database poll is in flight', async (t) => {
  const originalSetInterval = global.setInterval;
  let poll;
  let resolveDateQuery;
  let currentDateQueries = 0;

  global.setInterval = (callback) => {
    poll = callback;
    return 456;
  };
  t.after(() => {
    global.setInterval = originalSetInterval;
  });

  const fastify = {
    pg: {
      query: async (sql) => {
        if (sql.includes('CURRENT_DATE')) {
          currentDateQueries++;
          return new Promise((resolve) => { resolveDateQuery = resolve; });
        }
        return { rows: [] };
      },
    },
    log: { error: () => assert.fail('unexpected polling error') },
  };

  const stop = startCummulativesQueue(fastify);
  poll();
  assert.equal(currentDateQueries, 1);

  resolveDateQuery({ rows: [{ current_date: '2026-12-24' }] });
  await flushPromises();
  poll();
  await flushPromises();
  assert.equal(currentDateQueries, 2);
  stop();
});
