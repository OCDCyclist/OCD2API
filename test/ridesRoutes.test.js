const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');
const fastifyFactory = require('fastify');

const dbQueriesPaths = [require.resolve('../db/repositories/rides.ts'),require.resolve('../db/repositories/segments.ts'),require.resolve('../db/repositories/calculations.ts')];
const routePath = require.resolve('../routes/rides.ts');
const childRoutePaths = [
  '../routes/ride-lists.ts',
  '../routes/ride-detail.ts',
  '../routes/ride-mutations.ts',
  '../routes/ride-calculations.ts',
].map((path) => require.resolve(path));
const servicePath = require.resolve('../services/ride-service.ts');
const queryNames = [
  'getRidesLastMonth',
  'getRidesHistory',
  'getRidesByDate',
  'getRidesByYearMonth',
  'getRidesByYearMonthDayOfMonth',
  'getRidesByYearDOW',
  'getRidesByDOMMonth',
  'getRideById',
  'getSegmentEffortsByRideID',
  'getRidesSearch',
  'getLookback',
  'updateRide',
  'getRideMetricsById',
  'getRideHRR',
  'getRideMatchesById',
  'getRidesByDateRange',
  'getRideMetricsBinaryDetail',
  'calculatePowerCurve',
  'refreshPowerCurveForYear',
  'rideDetailData',
  'calculateRideBoundingBoxForRideId',
  'calculateRideBoundingBoxForYear',
  'calculatFractalDimensionForRideId',
  'calculateRideFractalDimensionForYear',
  'getRidesWithSimilarRoutes',
  'getRidesWithSimilarEfforts',
  'getRidesByYearTrainer',
];

function createHarness(overrides = {}) {
  const previousQueries = new Map(dbQueriesPaths.map((path) => [path, require.cache[path]]));
  const previousService = require.cache[servicePath];
  const previousRoute = require.cache[routePath];
  const previousChildRoutes = new Map(childRoutePaths.map((path) => [path, require.cache[path]]));
  const calls = [];
  const mockedQueries = new Module(dbQueriesPaths[0], module);
  mockedQueries.filename = dbQueriesPaths[0];
  mockedQueries.loaded = true;
  mockedQueries.exports = Object.fromEntries(queryNames.map((name) => [
    name,
    async (...args) => {
      calls.push([name, args]);
      if (overrides.fail === name) throw new Error(`${name} failed`);
      const result = overrides[name] ?? [{ rideid: 1, title: 'Ride' }];
      return typeof result === 'function' ? result(...args) : result;
    },
  ]));
  for (const path of dbQueriesPaths) require.cache[path] = mockedQueries;
  delete require.cache[servicePath];
  delete require.cache[routePath];
  for (const path of childRoutePaths) delete require.cache[path];
  const route = require(routePath);
  const fastify = fastifyFactory({ logger: false });
  let riderId = overrides.riderId ?? 7;
  const directCalls = [];
  fastify.decorate('authenticate', async (request) => {
    request.user = { riderId };
  });
  fastify.decorate('pg', {
    query: async (...args) => {
      directCalls.push(args);
      if (overrides.failDirectQuery) throw new Error('direct query failed');
      return { rows: [{ rideid: 8, riderid: 7, title: 'Ride' }], rowCount: 1 };
    },
  });

  return {
    route,
    fastify,
    calls,
    directCalls,
    setFailure(name) { overrides.fail = name; },
    setRiderId(value) { riderId = value; },
    restore() {
      delete require.cache[routePath];
      for (const path of childRoutePaths) {
        delete require.cache[path];
        const previous = previousChildRoutes.get(path);
        if (previous) require.cache[path] = previous;
      }
      for (const path of dbQueriesPaths) {
        delete require.cache[path];
        const previous = previousQueries.get(path);
        if (previous) require.cache[path] = previous;
      }
      delete require.cache[servicePath];
      if (previousService) require.cache[servicePath] = previousService;
      if (previousRoute) require.cache[routePath] = previousRoute;
    },
  };
}

test('serves ride listings, history, metrics, and similar-ride endpoints', async (t) => {
  const harness = createHarness({
    rideDetailData: [{ rideid: 1, title: 'Ride' }],
  });
  const originalError = console.error;
  console.error = () => {};
  t.after(async () => {
    console.error = originalError;
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  const getUrls = [
    '/ride/rides/lastmonth',
    '/ride/rides/years?years=2024,2025',
    '/ride/ridesByDate?date=2024-01-02',
    '/ride/ridesByYearMonth?year=2024&month=1',
    '/ride/ridesByYearMonthDOM?year=2024&month=1&dom=2',
    '/ride/ridesByYearDOW?year=2024&dow=1',
    '/ride/getRidesByDOMMonth?dom=2&month=1',
    '/ride/getRidesByDateRange?startDate=2024-01-01&endDate=2024-02-01',
    '/ride/ridesByYearTrainer?year=2024&trainer=true',
    '/ride/1',
    '/ride/segments/1',
    '/ride/lookback',
    '/ride/metrics/1',
    '/ride/matches/1',
    '/ride/hrr/1',
    '/ride/metricsbinary/1',
    '/ride/powercurve/1',
    '/ride/powercurve/refresh/2024',
    '/ride/powercurve/calculate/2024',
    '/ride/download/1',
    '/ride/boundingbox/1',
    '/ride/boundingbox/calculate/2024',
    '/ride/fractalDimension/1',
    '/ride/fractalDimension/calculate/2024',
    '/ride/getSimilarRides/route/1',
    '/ride/getSimilarRides/effort/1',
  ];
  for (const url of getUrls) {
    const response = await harness.fastify.inject({ method: 'GET', url });
    assert.equal(response.statusCode, 200, url);
  }

  const history = await harness.fastify.inject({
    method: 'POST',
    url: '/ride/rides/history',
    payload: { years: [2024] },
  });
  assert.equal(history.statusCode, 200);
  assert.deepEqual(harness.calls[1][1][2], [2024, 2025]);
  assert.ok(harness.calls.some(([name]) => name === 'getRideMatchesById'));
  assert.ok(harness.calls.some(([name]) => name === 'getRideHRR'));
});

test('preserves ride detail and metric response payloads', async (t) => {
  let rideDetail = {
    rideid: 1,
    date: '2024-06-01T12:00:00.000Z',
    distance: 25.5,
    speedavg: 15.2,
    speedmax: 30,
    cadence: 80,
    hravg: 120,
    hrmax: 160,
    title: 'Morning ride',
    poweravg: 150,
    powermax: 300,
    bikeid: null,
    bikename: 'no bike',
    stravaname: 'no bike',
    stravaid: null,
    comment: null,
    elevationgain: 500,
    elapsedtime: 3600,
    powernormalized: 155,
    intensityfactor: 0.8,
    tss: 64,
    matches: null,
    trainer: 0,
    elevationloss: 450,
    datenotime: null,
    device_name: null,
    fracdim: 1.2,
    tags: 'commute',
    calculated_weight_kg: null,
    cluster: null,
    hrzones: [100, 120, 140],
    powerzones: [100, 150, 200],
    cadencezones: [60, 80, 100],
  };
  const metrics = [{
    metric: 'watts',
    period: 30,
    metric_value: 225,
    starttime: '2024-06-01T12:15:00.000Z',
  }];
  const harness = createHarness({
    getRideById: () => rideDetail,
    getRideMetricsById: metrics,
  });
  t.after(async () => {
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  const detailResponse = await harness.fastify.inject('/ride/1');
  assert.equal(detailResponse.statusCode, 200);
  assert.deepEqual(JSON.parse(detailResponse.body), rideDetail);

  const metricsResponse = await harness.fastify.inject('/ride/metrics/1');
  assert.equal(metricsResponse.statusCode, 200);
  assert.deepEqual(JSON.parse(metricsResponse.body), metrics);

  rideDetail = {};
  const emptyRideResponse = await harness.fastify.inject('/ride/1');
  assert.equal(emptyRideResponse.statusCode, 200);
  assert.deepEqual(JSON.parse(emptyRideResponse.body), {});
});

test('validates ride query parameters and normalizes empty query results', async (t) => {
  const harness = createHarness({
    getRidesLastMonth: { unexpected: true },
  });
  const originalError = console.error;
  console.error = () => {};
  t.after(async () => {
    console.error = originalError;
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  assert.deepEqual(JSON.parse((await harness.fastify.inject('/ride/rides/lastmonth')).body), []);
  assert.equal((await harness.fastify.inject('/ride/rides/years')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/rides/years?years=20')).statusCode, 400);
  assert.equal((await harness.fastify.inject({
    method: 'POST',
    url: '/ride/rides/history',
    payload: { years: '2024' },
  })).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/ridesByDate?date=bad')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/ridesByYearMonth?year=x&month=1')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/ridesByYearMonth?year=2024&month=13')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/ridesByYearMonthDOM?year=2024&month=1&dom=32')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/ridesByYearDOW?year=2024&dow=8')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/getRidesByDOMMonth?dom=x&month=1')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/getRidesByDateRange?startDate=x&endDate=2024-01-01')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/ridesByYearTrainer?year=2024&trainer=invalid')).statusCode, 200);
  assert.equal((await harness.fastify.inject('/ride/metrics/nope')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/segments/nope')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/matches/nope')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/hrr/nope')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/metricsbinary/nope')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/powercurve/nope')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/powercurve/refresh/1999')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/powercurve/calculate/2101')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/download/nope')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/boundingbox/nope')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/boundingbox/calculate/nope')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/fractalDimension/nope')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/fractalDimension/calculate/1999')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/ride/getSimilarRides/route/0')).statusCode, 400);

  harness.setRiderId('bad');
  assert.equal((await harness.fastify.inject('/ride/rides/lastmonth')).statusCode, 400);
});

test('adds, edits, and searches rides with validation and database error handling', async (t) => {
  const harness = createHarness({
    getRidesSearch: async () => [{ rideid: 1 }],
  });
  const originalError = console.error;
  console.error = () => {};
  t.after(async () => {
    console.error = originalError;
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  const validRide = {
    date: '2024-01-02 12:00:00',
    distance: 10,
    speedAvg: 20,
    speedMax: 30,
    cadence: 80,
    hrAvg: 120,
    hrMax: 160,
    title: '<script>Ride</script>',
    powerAvg: 150,
    powerMax: 300,
    bikeID: 1,
    stravaID: 2,
    comment: '<img src=x onerror=alert(1)>',
    elevationGain: 100,
    elapsedTime: '01:02:03',
    powerNormalized: 140,
    trainer: 0,
  };
  assert.equal((await harness.fastify.inject({
    method: 'POST', url: '/ride/addRide', payload: {},
  })).statusCode, 400);
  assert.equal((await harness.fastify.inject({
    method: 'POST', url: '/ride/addRide', payload: { ...validRide, date: 'bad' },
  })).statusCode, 400);
  assert.equal((await harness.fastify.inject({
    method: 'POST', url: '/ride/addRide', payload: { ...validRide, trainer: 2 },
  })).statusCode, 400);
  assert.equal((await harness.fastify.inject({
    method: 'POST', url: '/ride/addRide', payload: { ...validRide, elapsedTime: 'bad' },
  })).statusCode, 400);
  assert.equal((await harness.fastify.inject({
    method: 'POST', url: '/ride/addRide', payload: { ...validRide, elapsedTime: '01:60:00' },
  })).statusCode, 400);
  assert.equal((await harness.fastify.inject({
    method: 'POST', url: '/ride/addRide', payload: { ...validRide, elapsedTime: '01:00:60' },
  })).statusCode, 400);
  const added = await harness.fastify.inject({
    method: 'POST', url: '/ride/addRide', payload: validRide,
  });
  assert.equal(added.statusCode, 201);
  assert.equal(harness.directCalls[0][1][7].includes('<script>'), false);
  assert.equal(harness.directCalls[0][1][12].includes('onerror'), false);

  assert.equal((await harness.fastify.inject('/ride/updateMetrics')).statusCode, 200);
  assert.equal((await harness.fastify.inject({
    method: 'POST', url: '/ride/1/update', payload: { title: 'Updated' },
  })).statusCode, 200);
  assert.equal((await harness.fastify.inject({
    method: 'POST', url: '/ride/search', payload: { keyword: 'ride' },
  })).statusCode, 200);
  assert.deepEqual(harness.calls.at(-1)[1][2].slice(-1), ['ride']);

  const failedQuery = createHarness({ fail: 'updateRide' });
  await failedQuery.fastify.register(failedQuery.route);
  assert.equal((await failedQuery.fastify.inject({
    method: 'POST', url: '/ride/1/update', payload: {},
  })).statusCode, 500);
  failedQuery.restore();
  await failedQuery.fastify.close();
});

test('returns 500 responses when ride queries and direct inserts fail', async (t) => {
  const harness = createHarness({ fail: 'getRideById', failDirectQuery: true });
  const originalError = console.error;
  console.error = () => {};
  t.after(async () => {
    console.error = originalError;
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  assert.equal((await harness.fastify.inject('/ride/1')).statusCode, 500);
  assert.equal((await harness.fastify.inject({
    method: 'POST',
    url: '/ride/addRide',
    payload: {
      date: '2024-01-02 12:00:00',
      distance: 10,
      speedAvg: 20,
      speedMax: 30,
      cadence: 80,
      hrAvg: 120,
      hrMax: 160,
      powerAvg: 150,
      powerMax: 300,
      elevationGain: 100,
      elapsedTime: '00:30:00',
      powerNormalized: 140,
      trainer: 0,
    },
  })).statusCode, 500);
});

test('returns error responses when ride read and calculation queries fail', async (t) => {
  const harness = createHarness();
  const originalError = console.error;
  console.error = () => {};
  t.after(async () => {
    console.error = originalError;
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  const failedQueries = [
    ['getRidesLastMonth', '/ride/rides/lastmonth'],
    ['getRidesHistory', '/ride/rides/years?years=2024'],
    ['getRidesHistory', '/ride/rides/history', 'POST', { years: [2024] }],
    ['getRidesByDate', '/ride/ridesByDate?date=2024-01-02'],
    ['getRidesByYearMonth', '/ride/ridesByYearMonth?year=2024&month=1'],
    ['getRidesByYearMonthDayOfMonth', '/ride/ridesByYearMonthDOM?year=2024&month=1&dom=2'],
    ['getRidesByYearDOW', '/ride/ridesByYearDOW?year=2024&dow=1'],
    ['getRidesByDOMMonth', '/ride/getRidesByDOMMonth?dom=2&month=1'],
    ['getRidesByDateRange', '/ride/getRidesByDateRange?startDate=2024-01-01&endDate=2024-02-01'],
    ['getRidesByYearTrainer', '/ride/ridesByYearTrainer?year=2024&trainer=false'],
    ['getRideById', '/ride/1'],
    ['getSegmentEffortsByRideID', '/ride/segments/1'],
    ['getLookback', '/ride/lookback'],
    ['getRideMetricsById', '/ride/metrics/1'],
    ['getRideMatchesById', '/ride/matches/1'],
    ['getRideHRR', '/ride/hrr/1'],
    ['getRideMetricsBinaryDetail', '/ride/metricsbinary/1'],
    ['calculatePowerCurve', '/ride/powercurve/1'],
    ['refreshPowerCurveForYear', '/ride/powercurve/refresh/2024'],
    ['refreshPowerCurveForYear', '/ride/powercurve/calculate/2024'],
    ['rideDetailData', '/ride/download/1'],
    ['calculateRideBoundingBoxForRideId', '/ride/boundingbox/1'],
    ['calculateRideBoundingBoxForYear', '/ride/boundingbox/calculate/2024'],
    ['calculatFractalDimensionForRideId', '/ride/fractalDimension/1'],
    ['calculateRideFractalDimensionForYear', '/ride/fractalDimension/calculate/2024'],
    ['getRidesWithSimilarRoutes', '/ride/getSimilarRides/route/1'],
    ['getRidesWithSimilarEfforts', '/ride/getSimilarRides/effort/1'],
  ];
  for (const [queryName, url, method = 'GET', payload] of failedQueries) {
    harness.setFailure(queryName);
    const response = await harness.fastify.inject({ method, url, payload });
    assert.equal(response.statusCode, 500, `${method} ${url}`);
  }
});
