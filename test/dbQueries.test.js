const assert = require('node:assert/strict');
const test = require('node:test');
const {
  getDashboard,
  getCummulatives,
  getCummulativesByYear,
  getFirstSegmentEffortDate,
  getRidesByDate,
  getRidesByDateRange,
  getRidesByDOMMonth,
  getRidesByYearDOW,
  getRidesByYearMonth,
  getRidesByYearMonthDayOfMonth,
  getRidesByYearTrainer,
  getRidesLastMonth,
  getMonthAndDOM,
  getYearAndMonth,
  getYearAndDOW,
  getWeightPeriodData,
  getWeightTrackerData,
  getRidesHistory,
  getRidesSearch,
  getStarredSegments,
  processSegmentEfforts,
  processRideStreams,
  processRideSegments,
  refreshPowerCurveForYear,
  updateSegmentStats,
  updateStarredSegments,
  upsertWeight,
  upsertRides,
  upsertStarredSegment,
  upsertStarredSegmentEffort,
} = {
  ...require('../db/repository')('weights'),
  ...require('../db/repositories/trends.ts'),
  ...require('../db/repository')('dashboard'),
  ...require('../db/repositories/rides.ts'),
  ...require('../db/repositories/segments.ts'),
  ...require('../db/repositories/calculations.ts'),
};

const createFastify = (query) => ({ pg: { query } });

test('upserts ride stream metadata so durable retries remain idempotent', async () => {
  const calls = [];
  const fastify = {
    pg: {
      query: async (...args) => {
        calls.push(args);
        return { rows: [] };
      },
    },
    s3Client: { send: async () => ({}) },
  };

  await processRideStreams(fastify, 7, 42, 99, null);
  await processRideStreams(fastify, 7, 42, 99, { watts: { data: [100] } });

  assert.equal(calls.length, 2);
  for (const [sql] of calls) {
    assert.match(sql, /ON CONFLICT \(rideid\)/);
    assert.match(sql, /DO UPDATE SET/);
  }
  assert.match(calls[0][0], /unable to obtain streams/);
  assert.match(calls[1][0], /filename = EXCLUDED\.filename/);
  assert.equal(calls[1][1][0], 42);
  assert.equal(calls[1][1][1], 99);
});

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

test('covers segment-date and starred-segment query result branches', async () => {
  const earliestDate = new Date('2024-01-02T03:04:05.000Z');
  assert.equal(
    await getFirstSegmentEffortDate(createFastify(async () => ({ rows: [{ earliestdate: earliestDate }] })), 7, 9),
    earliestDate,
  );
  assert.equal(await getFirstSegmentEffortDate(createFastify(async () => ({ rows: [] })), 7, 9), null);
  assert.equal(
    await getFirstSegmentEffortDate(createFastify(async () => ({ rows: [{ earliestdate: null }] })), 7, 9),
    null,
  );
  await assert.rejects(
    getFirstSegmentEffortDate(createFastify(async () => { throw new Error('offline'); }), 7, 9),
    /Database error fetching getFirstSegmentEffortDate.*offline/,
  );
  await assert.rejects(
    getFirstSegmentEffortDate(createFastify(async () => ({ rows: [] })), 7, '9'),
    /segmentId must be an integer/,
  );

  const segments = [{ id: 9, name: 'Hill' }];
  assert.deepEqual(await getStarredSegments(createFastify(async () => ({ rows: segments })), 7), segments);
  await assert.rejects(
    getStarredSegments(createFastify(async () => ({ rows: null })), 7),
    /Invalid data for getStarredSegments/,
  );
  await assert.rejects(
    getStarredSegments(createFastify(async () => { throw new Error('offline'); }), 7),
    /Database error fetching getStarredSegments.*offline/,
  );
});

test('skips malformed segment efforts without querying PostgreSQL', async () => {
  let queryCount = 0;
  const fastify = createFastify(async () => {
    queryCount++;
    return { rows: [], rowCount: 0 };
  });

  assert.equal(await upsertStarredSegmentEffort(fastify, 7, null), false);
  assert.equal(await upsertStarredSegmentEffort(fastify, 7, {}), false);
  assert.equal(queryCount, 0);
});

test('skips inserts for existing rides, segments, and efforts', async () => {
  const calls = [];
  const fastify = createFastify(async (...args) => {
    calls.push(args);
    return { rows: [{ id: 1 }], rowCount: 1 };
  });

  test('stores Strava rides using the ride-local UTC offset date', async () => {
    const calls = [];
    const fastify = {
      pg: {
        query: async (...args) => {
          calls.push(args);
          if (String(args[0]).includes('SELECT 1 FROM rides')) {
            return { rows: [], rowCount: 0 };
          }
          return { rows: [{ rideid: 42 }], rowCount: 1 };
        },
      },
    };

    await upsertRides(fastify, 7, [{
      id: 123,
      gear_id: 'bike',
      start_date: '2027-01-01T00:30:00Z',
      start_date_local: '2027-01-01T00:30:00Z',
      utc_offset: -8 * 60 * 60,
      distance: 1000,
      average_speed: 1,
      max_speed: 2,
      average_cadence: 80,
      average_heartrate: 120,
      max_heartrate: 170,
      name: 'New Year Eve',
      average_watts: 200,
      max_watts: 300,
      total_elevation_gain: 100,
      moving_time: 3600,
      weighted_average_watts: 210,
      type: 'Ride',
    }], 2581);

    const insert = calls.find(([sql]) => String(sql).includes('INSERT INTO rides'));
    assert.equal(insert[1][0], '2026-12-31T16:30:00');
  });

  assert.deepEqual(await upsertRides(fastify, 7, [{ id: 123 }], 2581), []);
  await upsertStarredSegment(fastify, 7, { id: 9 });
  await upsertStarredSegmentEffort(fastify, 7, { id: 10, segment: { id: 9 } });
  assert.equal(calls.length, 3);
});

test('skips segment-stat updates when converted values are incomplete', async (t) => {
  const originalError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalError;
  });

  let queryCount = 0;
  const fastify = createFastify(async () => {
    queryCount++;
    return { rows: [], rowCount: 0 };
  });

  await updateSegmentStats(fastify, 7, { id: 9 });
  assert.equal(queryCount, 0);
  assert.equal(await processRideSegments(fastify, 7, {}, { accesstoken: 'token' }), undefined);
});

test('skips absent and unstarred Strava segment data', async (t) => {
  let queryCount = 0;
  const fastify = createFastify(async () => {
    queryCount++;
    return { rows: [], rowCount: 0 };
  });
  const tokens = { accesstoken: 'token' };
  const originalError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalError;
  });

  assert.equal(await updateStarredSegments(fastify, 7, null, tokens), false);
  assert.equal(await updateStarredSegments(fastify, 7, {}, tokens), false);
  assert.equal(await processSegmentEfforts(fastify, 7, null), undefined);
  assert.equal(await processSegmentEfforts(fastify, 7, {}), undefined);
  assert.equal(await processSegmentEfforts(fastify, 7, [null]), undefined);
  assert.equal(await processRideSegments(fastify, 7, null, tokens), false);
  assert.equal(
    await processRideSegments(fastify, 7, {
      segment_efforts: [{ segment: { starred: false } }, null],
    }, tokens),
    undefined,
  );
  assert.equal(await updateStarredSegments(fastify, 7, [null], tokens), undefined);
  assert.equal(queryCount, 0);
});

test('covers weight-query period normalization and database error wrapping', async () => {
  const calls = [];
  const rows = [{ weight: 70 }];
  const fastify = createFastify(async (...args) => {
    calls.push(args);
    return { rows };
  });

  assert.deepEqual(await getWeightTrackerData(fastify, 7), { rows });
  assert.deepEqual(await getWeightPeriodData(fastify, 7, ' YEAR '), rows);
  assert.deepEqual(calls[1][1], [7, 'year']);
  await getWeightPeriodData(fastify, 7, 2024);
  assert.deepEqual(calls[2][1], [7, 'month']);

  await assert.rejects(
    getWeightTrackerData(createFastify(async () => { throw new Error('offline'); }), 7),
    /Database error fetching getWeightTrackerData with riderId 7: offline/,
  );
  await assert.rejects(
    getWeightPeriodData(createFastify(async () => ({ rows: null })), 7, 'week'),
    /Database error fetching getWeightPeriodData with riderId 7: Invalid data/,
  );
  await assert.rejects(
    getWeightPeriodData(createFastify(async () => { throw new Error('offline'); }), 7, 'week'),
    /Database error fetching getWeightPeriodData with riderId 7: offline/,
  );
});

test('validates every weight-upsert input and logs database errors', async (t) => {
  const originalError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalError;
  });

  const fastify = createFastify(async () => ({ rows: [{ weight: 70 }] }));
  const validArgs = [fastify, 7, '2024-01-01', 70, 0.2, 0.5];
  assert.deepEqual(await upsertWeight(...validArgs), { rows: [{ weight: 70 }] });
  await assert.rejects(upsertWeight(fastify, '7', ...validArgs.slice(2)), /riderId must be valid/);
  await assert.rejects(upsertWeight(fastify, 7, 'invalid', ...validArgs.slice(3)), /date must be valid/);
  await assert.rejects(upsertWeight(fastify, 7, validArgs[2], NaN, 0.2, 0.5), /weight must be valid/);
  await assert.rejects(upsertWeight(fastify, 7, validArgs[2], 70, NaN, 0.5), /bodyfatfraction must be valid/);
  await assert.rejects(upsertWeight(fastify, 7, validArgs[2], 70, 0.2, NaN), /bodyh2ofraction must be valid/);

  assert.equal(
    await upsertWeight(
      createFastify(async () => { throw new Error('offline'); }),
      ...validArgs.slice(1),
    ),
    undefined,
  );
});

test('covers cumulative query validation and malformed database results', async () => {
  assert.deepEqual(await getCummulatives(createFastify(async () => ({ rows: [] })), 7), []);
  await assert.rejects(
    getCummulatives(createFastify(async () => ({ rows: null })), 7),
    /Database error fetching getCummulatives.*Invalid data/,
  );
  await assert.rejects(
    getCummulatives(createFastify(async () => { throw new Error('offline'); }), 7),
    /Database error fetching getCummulatives.*offline/,
  );

  const calls = [];
  const fastify = createFastify(async (...args) => {
    calls.push(args);
    return { rows: [] };
  });
  assert.deepEqual(await getCummulativesByYear(fastify, 7, []), []);
  assert.deepEqual(calls[0][1], [7, []]);
  await assert.rejects(getCummulativesByYear(fastify, 7, '2024'), /years values must be an array/);
  await assert.rejects(getCummulativesByYear(fastify, 7, [2024, '2025']), /years values must be integers/);
  await assert.rejects(
    getCummulativesByYear(createFastify(async () => ({ rows: null })), 7, [2024]),
    /Database error fetching getCummulativesByYear.*Invalid data/,
  );
  await assert.rejects(
    getCummulativesByYear(createFastify(async () => { throw new Error('offline'); }), 7, [2024]),
    /Database error fetching getCummulativesByYear.*offline/,
  );

  await assert.rejects(
    getYearAndMonth(createFastify(async () => ({ rows: null })), 7),
    /Database error fetching getYearAndMonth.*Invalid data/,
  );
  await assert.rejects(
    getYearAndMonth(createFastify(async () => { throw new Error('offline'); }), 7),
    /Database error fetching getYearAndMonth.*offline/,
  );
});

test('covers dashboard and date-aggregate result validation', async () => {
  await assert.rejects(
    getDashboard(createFastify(async () => ({ rows: [] })), 7),
    /Database error fetching getDashboard.*Invalid data/,
  );
  await assert.rejects(
    getDashboard(createFastify(async () => { throw new Error('offline'); }), 7),
    /Database error fetching getDashboard.*offline/,
  );

  for (const [query, name] of [
    [getYearAndDOW, 'getYearAndDOW'],
    [getMonthAndDOM, 'getMonthAndDOM'],
  ]) {
    assert.deepEqual(await query(createFastify(async () => ({ rows: [] })), 7), []);
    await assert.rejects(
      query(createFastify(async () => ({ rows: null })), 7),
      new RegExp(`Database error fetching ${name}.*Invalid data`),
    );
    await assert.rejects(
      query(createFastify(async () => { throw new Error('offline'); }), 7),
      new RegExp(`Database error fetching ${name}.*offline`),
    );
  }
});

test('covers ride-list query result and database-error branches', async () => {
  const rideQueries = [
    ['getRidesLastMonth', getRidesLastMonth, [7]],
    ['getRidesByDate', getRidesByDate, [7, '2024-01-01']],
    ['getRidesByYearMonth', getRidesByYearMonth, [7, 2024, 1]],
    ['getRidesByYearMonthDayOfMonth', getRidesByYearMonthDayOfMonth, [7, 2024, 1, 1]],
    ['getRidesByYearDOW', getRidesByYearDOW, [7, 2024, 1]],
    ['getRidesByDOMMonth', getRidesByDOMMonth, [7, 1, 1]],
    ['getRidesByDateRange', getRidesByDateRange, [7, '2024-01-01', '2024-02-01']],
    ['getRidesByYearTrainer', getRidesByYearTrainer, [7, 2024, true]],
  ];

  for (const [name, query, args] of rideQueries) {
    assert.deepEqual(await query(createFastify(async () => ({ rows: [] })), ...args), [], `${name} empty result`);
    await assert.rejects(
      query(createFastify(async () => ({ rows: null })), ...args),
      /Database error.*Invalid data/,
      `${name} malformed result`,
    );
    await assert.rejects(
      query(createFastify(async () => { throw new Error('offline'); }), ...args),
      /Database error.*offline/,
      `${name} query error`,
    );
  }
});

test('rejects invalid ride-list filters before querying', async () => {
  const fastify = createFastify(async () => ({ rows: [] }));
  const invalidCases = [
    [getRidesByDate, [fastify, 7, 'invalid'], /date must be provided/],
    [getRidesByYearMonth, [fastify, 7, '2024', 1], /year must be an integer/],
    [getRidesByYearMonth, [fastify, 7, 2024, 13], /month must be an integer/],
    [getRidesByYearMonthDayOfMonth, [fastify, 7, 2024, 13, 1], /month must be an integer/],
    [getRidesByYearMonthDayOfMonth, [fastify, 7, 2024, 1, 32], /day of month/],
    [getRidesByYearDOW, [fastify, 7, 2024, 8], /dow/],
    [getRidesByDOMMonth, [fastify, 7, 32, 1], /dom/],
    [getRidesByDOMMonth, [fastify, 7, 1, 13], /month/],
    [getRidesByDateRange, [fastify, 7, 'invalid', '2024-02-01'], /startDate/],
    [getRidesByDateRange, [fastify, 7, '2024-01-01', 'invalid'], /endDate/],
    [getRidesByYearTrainer, [fastify, 7, 2024, 'true'], /trainer must be a boolean/],
  ];

  for (const [query, args, expectedError] of invalidCases) {
    await assert.rejects(query(...args), expectedError);
  }
});
