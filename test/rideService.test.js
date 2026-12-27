const assert = require('node:assert/strict');
const test = require('node:test');
const {
  RideValidationError,
  buildRideSearchFilters,
  createRide,
  queueRideMetricUpdateSafely,
} = require('../services/ride-service.ts');

test('shapes ride search filters without changing falsy-value semantics', () => {
  assert.deepEqual(buildRideSearchFilters({
    startDate: '2025-01-01',
    minDistance: 0,
    keyword: '',
  }), [
    '2025-01-01', null, null, null, null, null,
    null, null, null, null, null, null,
    null, null, null, null, null,
  ]);
});

test('validates ride creation before database access', async () => {
  let queried = false;
  const fastify = {
    log: { error() {} },
    pg: {
      query: async () => {
        queried = true;
        return { rows: [] };
      },
    },
  };

  await assert.rejects(
    createRide(fastify, 7, {
      date: 'invalid',
      distance: 1,
      speedAvg: 1,
      speedMax: 1,
      cadence: 1,
      hrAvg: 1,
      hrMax: 1,
      title: 'Ride',
      powerAvg: 1,
      powerMax: 1,
      bikeID: 1,
      stravaID: 1,
      comment: '',
      elevationGain: 1,
      elapsedTime: '01:00:00',
      powerNormalized: 1,
      trainer: 0,
    }),
    (error) => error instanceof RideValidationError && /date format/.test(error.message),
  );
  assert.equal(queried, false);
});

test('does not fail completed ride writes when enqueueing a follow-up job fails', async () => {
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

  assert.equal(await queueRideMetricUpdateSafely(fastify, 7), null);
  assert.equal(logged, true);
});
