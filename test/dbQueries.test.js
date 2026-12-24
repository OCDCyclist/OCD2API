const assert = require('node:assert/strict');
const test = require('node:test');
const { getDashboard, getRidesHistory, getRidesSearch, refreshPowerCurveForYear } = require('../db/dbQueries');

const createFastify = (query) => ({ pg: { query } });

test('reads dashboard and ride history data and validates filter inputs', async () => {
  const calls = [];
  const fastify = createFastify(async (...args) => {
    calls.push(args);
    return { rows: [{ rideid: 1 }] };
  });

  assert.deepEqual(await getDashboard(fastify, 7), { rideid: 1 });
  assert.deepEqual(await getRidesHistory(fastify, 7, [2024, 2025]), [{ rideid: 1 }]);
  await assert.rejects(getRidesHistory(fastify, 7, '2024'), /years must be an array/);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1][1], [7, [2024, 2025]]);
});

test('searches rides and wraps query failures with the actual filters', async () => {
  const filterParams = Array(17).fill(null);
  const fastify = createFastify(async () => ({ rows: [{ rideid: 2 }] }));

  assert.deepEqual(await getRidesSearch(fastify, 7, filterParams), [{ rideid: 2 }]);
  await assert.rejects(getRidesSearch(fastify, 7, null), /filterParams must be an array/);
  await assert.rejects(
    getRidesSearch(createFastify(async () => { throw new Error('offline'); }), 7, filterParams),
    /Database error fetching get_rides_search.*filterParams.*offline/,
  );
});

test('reports an empty yearly power-curve result with its rider and year', async () => {
  await assert.rejects(
    refreshPowerCurveForYear(createFastify(async () => ({ rows: [] })), 7, 2024),
    /No power data found for riderid: 7 year: 2024/,
  );
});
