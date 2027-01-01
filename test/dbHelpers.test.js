const assert = require('node:assert/strict');
const test = require('node:test');
const {
  calculatePowerCurve,
  convertZonesToObject,
  getRiderFTP,
  getRiderMatchDefinitions,
  getRiderHRRConfiguration,
  getRiderZones,
  insertMetrics,
  storeRideMetrics,
  updateNormalizedPowerMetric,
  upsertRideMatch,
  updateRideZones,
  upsertRiderHRRecoveryConfig,
  upsertRideRecovery,
} = require('../db/dbHelpers');
const { compress } = require('../utility/compression');
const { DEFAULT_ZONES } = require('../utility/general');

const createFastify = (query, log = {}) => ({ pg: { query }, log });

test('validates database helpers and fills in default rider zones', async () => {
  const fastify = createFastify(async () => ({ rows: [] }));
  await assert.rejects(getRiderFTP({}, 7), /Invalid parameter: fastify must be provided/);
  await assert.rejects(getRiderFTP(fastify, '7'), /riderId must be an integer/);
  assert.deepEqual(convertZonesToObject(fastify, [
    { zonetype: 'HR', zonevalues: '100,120' },
  ]), {
    HR: [100, 120],
    Power: DEFAULT_ZONES.Power.split(',').map(Number),
    Cadence: DEFAULT_ZONES.Cadence.split(',').map(Number),
  });
});

test('reads rider FTP, match definitions, recovery configuration, and zones', async () => {
  const responses = [
    { rows: [{ propertyvalue: '250' }] },
    { rows: [{ type: 'power', period: 60, targetftp: 200 }] },
    { rows: [{ minpeakpower: 300 }] },
    { rows: [{ zonetype: 'Power', zonevalues: '100,200' }] },
  ];
  const calls = [];
  const fastify = createFastify(async (...args) => {
    calls.push(args);
    return responses.shift();
  });

  assert.equal(await getRiderFTP(fastify, 7), 250);
  assert.deepEqual(await getRiderMatchDefinitions(fastify, 7), [
    { type: 'power', period: 60, targetftp: 200 },
  ]);
  assert.deepEqual(await getRiderHRRConfiguration(fastify, 7), { minpeakpower: 300 });
  assert.deepEqual(await getRiderZones(fastify, 7), [
    { zonetype: 'Power', zonevalues: '100,200' },
  ]);
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[0][1], [7]);
});

test('wraps database failures from rider configuration reads', async () => {
  const fastify = createFastify(async () => { throw new Error('offline'); });

  await assert.rejects(getRiderFTP(fastify, 7), /Database error fetching getRiderFTP.*offline/);
  await assert.rejects(getRiderMatchDefinitions(fastify, 7), /Database error fetching getRiderMatchDefinitions.*offline/);
  await assert.rejects(getRiderHRRConfiguration(fastify, 7), /Database error fetching getRiderHRRConfiguration.*offline/);
  await assert.rejects(getRiderZones(fastify, 7), /Database error fetching getRiderZones.*offline/);
});

test('stores metrics and issues ride and match updates', async () => {
  const calls = [];
  const fastify = createFastify(async (...args) => {
    calls.push(args);
    return { rows: [], rowCount: 1 };
  });

  await insertMetrics(fastify, 42, [
    { metric: 'normalized', period: 30, metric_value: 200, startIndex: 2 },
  ]);
  await storeRideMetrics(fastify, 42, {
    watts: { data: [100, 200] },
    latlng: { data: [[1, 2], [3, 4]] },
  });
  await updateNormalizedPowerMetric(fastify, 7, 42);
  await upsertRideMatch(fastify, 42, 'power', 30, 250, 2, 30, 200, 200, 210, 150);
  await updateRideZones(fastify, 42, [[1], [2], [3]]);

  assert.equal(calls.length, 5);
  assert.match(calls[0][0], /INSERT INTO rides_metric_detail/);
  assert.match(calls[1][0], /INSERT INTO ride_metrics_binary/);
  assert.equal(calls[1][1].length, 10);
  assert.match(calls[2][0], /UPDATE rides/);
  assert.match(calls[3][0], /INSERT INTO public\.rides_matches_new/);
  assert.deepEqual(calls[4][1], [42, [1], [2], [3]]);
});

test('logs database errors while attempting to upsert a ride match', async () => {
  const errors = [];
  const fastify = createFastify(
    async () => { throw new Error('offline'); },
    { error: (fields, message) => errors.push({ fields, message }) },
  );

  await upsertRideMatch(fastify, 42, 'power', 30, 250, 2, 30, 200, 200, 210, 150);

  assert.equal(errors[0].message, 'Database error in upsertRideMatch');
  assert.equal(errors[0].fields.rideid, 42);
  assert.deepEqual(errors[0].fields.values, [42, 'power', 30, 250, 2, 30, 200, 200, 210, 150]);
});

test('upserts recovery data and skips empty optional writes', async () => {
  const calls = [];
  const fastify = createFastify(async (...args) => {
    calls.push(args);
    return { rows: [], rowCount: 1 };
  });

  await upsertRiderHRRecoveryConfig(fastify, 7, null);
  await upsertRiderHRRecoveryConfig(fastify, 7, {
    minPeakPower: 300,
    minEffortDurationSec: 10,
    minPeakHR: 170,
    stopPedalingThreshold: 5,
    maxHRRWindowSec: 60,
    samplingRateHz: 1,
  });
  await upsertRideRecovery(fastify, 42, []);
  await upsertRideRecovery(fastify, 42, [
    { start: 1, end: 10, idxPeakPower: 2, idxHRPeak: 4, idxStopPedaling: 6 },
    { start: 11, end: 20, idxPeakPower: 12, idxHRPeak: 14, idxStopPedaling: 16 },
  ]);
  await updateRideZones(fastify, 42, []);

  assert.equal(calls.length, 3);
  assert.match(calls[0][0], /rider_hrrecovery_config/);
  assert.match(calls[1][0], /rides_recovery_metrics/);
  assert.match(calls[2][0], /rides_recovery_metrics/);
});

test('calculates and persists a power curve from compressed ride watts', async () => {
  const calls = [];
  const watts = compress([100], Uint16Array);
  const fastify = createFastify(async (query, params) => {
    calls.push([query, params]);
    if (query.includes('SELECT') && query.includes('b.watts')) {
      return { rows: [{ watts }] };
    }
    if (query.includes('getRiderWeight')) {
      return { rows: [{ getriderweight: 200 }] };
    }
    if (query.includes('max_power_watts')) {
      return { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 1 };
  });

  assert.equal(await calculatePowerCurve(fastify, 7, 42), 1);
  assert.match(calls[0][0], /b\.watts/);
  assert.match(calls[1][0], /SET\s+power_curve/);
  assert.ok(calls.some(([query]) => /INSERT INTO\s+power_curve/.test(query)));
});

test('covers power curve comparisons, missing weights, and caught failures', async () => {
  const errors = [];

  const watts = compress([100], Uint16Array);
  const calls = [];
  const fastify = createFastify(async (query, params) => {
    calls.push([query, params]);
    if (query.includes('b.watts')) return { rows: [{ watts }] };
    if (query.includes('getRiderWeight')) return { rows: [] };
    if (query.includes('max_power_watts')) {
      return { rows: [{ max_power_watts: 0 }], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  });

  assert.equal(await calculatePowerCurve(fastify, 7, 42), 1);
  assert.ok(calls.some(([query]) => /INSERT INTO\s+power_curve/.test(query)));

  for (const [result, message] of [
    [{ rows: [] }, /No power data found for riderid: 7 rideId: 42/],
    [{ rows: [{ watts: compress([100], Uint8Array) }] }, /multiple of 2/],
  ]) {
    await calculatePowerCurve(createFastify(
      async () => result,
      { error: (fields, logMessage) => errors.push({ fields, message: logMessage }) },
    ), 7, 42);
    assert.match(errors.at(-1).fields.err.message, message);
  }

  await calculatePowerCurve(createFastify(
    async () => { throw new Error('offline'); },
    { error: (fields, logMessage) => errors.push({ fields, message: logMessage }) },
  ), 7, 42);
  assert.match(errors.at(-1).fields.err.message, /offline/);
});

test('covers malformed rider configuration results and zone conversion branches', async () => {
  const malformedResults = [
    [getRiderFTP, { rows: [] }, /getRiderFTP.*Invalid data/],
    [getRiderMatchDefinitions, { rows: null }, /getRiderMatchDefinitions.*Invalid data/],
    [getRiderHRRConfiguration, { rows: [] }, /getRiderHRRConfiguration.*Invalid data/],
    [getRiderZones, { rows: null }, /getRiderZones.*Invalid data/],
  ];

  for (const [helper, result, expectedError] of malformedResults) {
    await assert.rejects(helper(createFastify(async () => result), 7), expectedError);
  }

  const fastify = createFastify(async () => ({ rows: [] }));
  assert.deepEqual(convertZonesToObject(fastify, [
    { zonetype: 'Power', zonevalues: '1,2' },
    { zonetype: 'Cadence', zonevalues: '3,4' },
    { zonetype: 'HR', zonevalues: '5,6' },
  ]), {
    Power: [1, 2],
    Cadence: [3, 4],
    HR: [5, 6],
  });
});

test('logs failures from metric and recovery writes and covers zone-array lengths', async () => {
  const errors = [];
  const fastify = createFastify(
    async () => { throw new Error('offline'); },
    {
      error: (fields, message) => errors.push({ level: 'error', fields, message }),
      warn: (fields, message) => errors.push({ level: 'warn', fields, message }),
    },
  );
  const metric = { metric: 'normalized', period: 30, metric_value: 200, startIndex: 2 };
  const config = {
    minPeakPower: 300,
    minEffortDurationSec: 10,
    minPeakHR: 170,
    stopPedalingThreshold: 5,
    maxHRRWindowSec: 60,
    samplingRateHz: 1,
  };
  const recovery = {
    start: 1,
    end: 10,
    idxPeakPower: 2,
    idxHRPeak: 4,
    idxStopPedaling: 6,
  };

  await insertMetrics(fastify, 42, [metric]);
  await storeRideMetrics(fastify, 42, {
    watts: { data: [100] },
    heartrate: { data: [120] },
    cadence: { data: [80] },
    velocity_smooth: { data: [10] },
    altitude: { data: [100] },
    distance: { data: [1000] },
    temp: { data: [20] },
    latlng: { data: [[1, 2]] },
    time: { data: [1] },
  });
  await updateNormalizedPowerMetric(fastify, 7, 42);
  await upsertRiderHRRecoveryConfig(fastify, 7, config);
  await upsertRideRecovery(fastify, 42, [recovery]);
  await upsertRideRecovery(fastify, 42, null);
  await updateRideZones(fastify, 42, [[1]]);
  await updateRideZones(fastify, 42, [[1], [2]]);

  assert.equal(errors.length, 8);

  const calls = [];
  const successfulFastify = createFastify(async (...args) => {
    calls.push(args);
    return { rows: [], rowCount: 1 };
  });
  await updateRideZones(successfulFastify, 42, [[1]]);
  await updateRideZones(successfulFastify, 42, [[1], [2]]);
  assert.deepEqual(calls.map(([, params]) => params), [
    [42, [1], [], []],
    [42, [1], [2], []],
  ]);
});

test('validates Fastify dependencies and identifiers across database helpers', async () => {
  const fastify = createFastify(async () => ({ rows: [] }));
  const invalidFastifyCases = [
    () => calculatePowerCurve({}, 7, 42),
    () => getRiderFTP({}, 7),
    () => getRiderMatchDefinitions({}, 7),
    () => getRiderHRRConfiguration({}, 7),
    () => getRiderZones({}, 7),
    () => insertMetrics({}, 42, []),
    () => storeRideMetrics({}, 42, {}),
    () => updateNormalizedPowerMetric({}, 7, 42),
    () => upsertRideMatch({}, 42, 'power', 30, 250, 2, 30, 200, 200, 210, 150),
    () => updateRideZones({}, 42, [[1]]),
    () => upsertRiderHRRecoveryConfig({}, 7, {}),
    () => upsertRideRecovery({}, 42, [{ start: 1 }]),
  ];

  for (const call of invalidFastifyCases) {
    await assert.rejects(call(), /fastify/i);
  }

  assert.throws(() => convertZonesToObject({}, []), /fastify/i);
  await assert.rejects(calculatePowerCurve(fastify, '7', 42), /riderId must be an integer/);
  await assert.rejects(calculatePowerCurve(fastify, 7, '42'), /rideid must be an integer/);
  await assert.rejects(getRiderMatchDefinitions(fastify, '7'), /riderId must be an integer/);
  await assert.rejects(getRiderHRRConfiguration(fastify, '7'), /riderId must be an integer/);
  await assert.rejects(getRiderZones(fastify, '7'), /riderId must be an integer/);
});
