const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');
const fastifyFactory = require('fastify');

const dbQueriesPaths = [require.resolve('../db/repositories/trends.ts')];
const processFilePath = require.resolve('../processing/processExistingFile');
const queuePath = require.resolve('../processing/cummulativesQueue');
const routePath = require.resolve('../routes/ocds.ts');
const childRoutePaths = [
  '../routes/ocd-aggregates.ts',
  '../routes/ocd-achievements.ts',
  '../routes/ocd-maintenance.ts',
].map((path) => require.resolve(path));

function mockDependencies(overrides = {}) {
  const paths = [...dbQueriesPaths, processFilePath, queuePath, ...childRoutePaths, routePath];
  const previous = new Map(paths.map((path) => [path, require.cache[path]]));
  const mockedQueries = new Module(dbQueriesPaths[0], module);
  mockedQueries.filename = dbQueriesPaths[0];
  mockedQueries.loaded = true;
  mockedQueries.exports = {
    getCummulativesByYear: async (...args) => overrides.getCummulativesByYear(...args),
    getYearAndMonth: async (...args) => overrides.getYearAndMonth(...args),
    getYearAndDOW: async (...args) => overrides.getYearAndDOW(...args),
    getMonthAndDOM: async (...args) => overrides.getMonthAndDOM(...args),
    getStreaks_1_day: async (...args) => overrides.getStreaks_1_day(...args),
    getStreaks_7days200: async (...args) => overrides.getStreaks_7days200(...args),
    getMilestoness_TenK: async (...args) => overrides.getMilestoness_TenK(...args),
    getOutdoorIndoor: async (...args) => overrides.getOutdoorIndoor(...args),
    getOutdoorIndoorYearMonth: async (...args) => overrides.getOutdoorIndoorYearMonth(...args),
    getRideDayFractions: async (...args) => overrides.getRideDayFractions(...args),
    getRiderCenturies: async (...args) => overrides.getRiderCenturies(...args),
    getRiderCenturiesDetail: async (...args) => overrides.getRiderCenturiesDetail(...args),
  };
  const mockedProcessFile = new Module(processFilePath, module);
  mockedProcessFile.filename = processFilePath;
  mockedProcessFile.loaded = true;
  mockedProcessFile.exports = {
    processExistingRideFile: async (...args) => overrides.processExistingRideFile(...args),
  };
  const queue = require(queuePath);
  const mockedQueue = new Module(queuePath, module);
  mockedQueue.filename = queuePath;
  mockedQueue.loaded = true;
  mockedQueue.exports = {
    normalizeCummulativesDate: queue.normalizeCummulativesDate,
    enqueueCummulativesRefresh: async (...args) => overrides.enqueueCummulativesRefresh(...args),
  };
  for (const path of dbQueriesPaths) require.cache[path] = mockedQueries;
  require.cache[processFilePath] = mockedProcessFile;
  require.cache[queuePath] = mockedQueue;
  delete require.cache[routePath];
  for (const path of childRoutePaths) delete require.cache[path];

  return {
    route: require(routePath),
    restore() {
      for (const path of paths) {
        delete require.cache[path];
        const cachedModule = previous.get(path);
        if (cachedModule) require.cache[path] = cachedModule;
      }
    },
  };
}

test('serves cumulatives, streaks, milestone, and rider summary endpoints', async (t) => {
  const queryNames = [
    'getCummulativesByYear',
    'getYearAndMonth',
    'getYearAndDOW',
    'getMonthAndDOM',
    'getStreaks_1_day',
    'getStreaks_7days200',
    'getMilestoness_TenK',
    'getOutdoorIndoor',
    'getOutdoorIndoorYearMonth',
    'getRideDayFractions',
    'getRiderCenturies',
    'getRiderCenturiesDetail',
  ];
  let invalidResult;
  let failQuery;
  const calls = [];
  const overrides = Object.fromEntries(queryNames.map((name) => [
    name,
    async (...args) => {
      calls.push([name, args]);
      if (failQuery === name) throw new Error('database unavailable');
      if (invalidResult === name) return { unexpected: true };
      return [{ source: name }];
    },
  ]));
  const harness = mockDependencies(overrides);
  const originalError = console.error;
  console.error = () => {};
  let riderId = '7';
  const fastify = fastifyFactory({ logger: false });
  fastify.decorate('authenticate', async (request) => {
    request.user = { riderId };
  });
  t.after(async () => {
    console.error = originalError;
    harness.restore();
    await fastify.close();
  });
  await fastify.register(harness.route);

  const endpoints = [
    ['/ocds/cummulatives?years=2024,2025', 'getCummulativesByYear'],
    ['/ocds/yearandmonth', 'getYearAndMonth'],
    ['/ocds/yearanddow', 'getYearAndDOW'],
    ['/ocds/monthanddom', 'getMonthAndDOM'],
    ['/ocds/streaks/1', 'getStreaks_1_day'],
    ['/ocds/streaks/7days200', 'getStreaks_7days200'],
    ['/ocds/milestones/TenK', 'getMilestoness_TenK'],
    ['/ocds/outdoorindoor', 'getOutdoorIndoor'],
    ['/ocds/outdoorindooryearmonth', 'getOutdoorIndoorYearMonth'],
    ['/ocds/ridedayfractions', 'getRideDayFractions'],
    ['/ocds/centuries', 'getRiderCenturies'],
    ['/ocds/centuriesdetail', 'getRiderCenturiesDetail'],
  ];
  for (const [url, queryName] of endpoints) {
    const response = await fastify.inject({ method: 'GET', url });
    assert.equal(response.statusCode, 200, url);
    assert.deepEqual(JSON.parse(response.body), [{ source: queryName }], url);
  }

  assert.deepEqual(calls[0][1][2], [2024, 2025]);
  invalidResult = 'getOutdoorIndoor';
  assert.deepEqual(
    JSON.parse((await fastify.inject('/ocds/outdoorindoor')).body),
    [],
  );
  failQuery = 'getRiderCenturies';
  assert.equal((await fastify.inject('/ocds/centuries')).statusCode, 500);

  riderId = 'invalid';
  assert.equal((await fastify.inject('/ocds/yearandmonth')).statusCode, 400);
});

test('covers validation, malformed-result, and database-error branches across summary routes', async (t) => {
  const queryNames = [
    'getCummulativesByYear',
    'getYearAndMonth',
    'getYearAndDOW',
    'getMonthAndDOM',
    'getStreaks_1_day',
    'getStreaks_7days200',
    'getMilestoness_TenK',
    'getOutdoorIndoor',
    'getOutdoorIndoorYearMonth',
    'getRideDayFractions',
    'getRiderCenturies',
    'getRiderCenturiesDetail',
  ];
  const endpoints = [
    '/ocds/cummulatives?years=2024',
    '/ocds/yearandmonth',
    '/ocds/yearanddow',
    '/ocds/monthanddom',
    '/ocds/streaks/1',
    '/ocds/streaks/7days200',
    '/ocds/milestones/TenK',
    '/ocds/outdoorindoor',
    '/ocds/outdoorindooryearmonth',
    '/ocds/ridedayfractions',
    '/ocds/centuries',
    '/ocds/centuriesdetail',
  ];
  let outcome = 'malformed';
  let riderId = '7';
  const overrides = Object.fromEntries(queryNames.map((name) => [
    name,
    async () => {
      if (outcome === 'error') throw new Error('database unavailable');
      return outcome === 'malformed' ? { unexpected: true } : [];
    },
  ]));
  const harness = mockDependencies({
    ...overrides,
    enqueueCummulativesRefresh: async () => {},
    processExistingRideFile: async () => {},
  });
  const originalError = console.error;
  console.error = () => {};
  const fastify = fastifyFactory({ logger: false });
  fastify.decorate('authenticate', async (request) => {
    request.user = { riderId };
  });
  fastify.decorate('pg', { query: async () => ({ rows: [], rowCount: 1 }) });
  t.after(async () => {
    console.error = originalError;
    harness.restore();
    await fastify.close();
  });
  await fastify.register(harness.route);

  for (const url of endpoints) {
    const response = await fastify.inject(url);
    assert.equal(response.statusCode, 200, `${url} malformed result`);
    assert.deepEqual(JSON.parse(response.body), [], `${url} malformed result`);
  }
  assert.equal((await fastify.inject('/ocds/cummulatives')).statusCode, 200);

  outcome = 'error';
  for (const url of endpoints) {
    assert.equal((await fastify.inject(url)).statusCode, 500, `${url} query error`);
  }

  riderId = 'invalid';
  for (const url of endpoints) {
    assert.equal((await fastify.inject(url)).statusCode, 400, `${url} invalid rider`);
  }
  assert.equal((await fastify.inject({
    method: 'POST',
    url: '/ocds/refresh/cummulatives',
    payload: { date: '2025-01-02' },
  })).statusCode, 400);
  assert.equal((await fastify.inject({
    method: 'POST',
    url: '/ocds/reprocess/filename',
    payload: { filename: 'ride.json' },
  })).statusCode, 400);
});

test('queues cumulative refreshes and reprocesses named ride files', async (t) => {
  const calls = [];
  let enqueueError = false;
  const harness = mockDependencies({
    ...Object.fromEntries([
      'getCummulativesByYear',
      'getYearAndMonth',
      'getYearAndDOW',
      'getMonthAndDOM',
      'getStreaks_1_day',
      'getStreaks_7days200',
      'getMilestoness_TenK',
      'getOutdoorIndoor',
      'getOutdoorIndoorYearMonth',
      'getRideDayFractions',
      'getRiderCenturies',
      'getRiderCenturiesDetail',
    ].map((name) => [name, async () => []])),
    enqueueCummulativesRefresh: async (...args) => {
      calls.push(args);
      if (enqueueError) throw new Error('queue unavailable');
    },
    processExistingRideFile: async (...args) => calls.push(args),
  });
  const fastify = fastifyFactory({ logger: false });
  fastify.decorate('authenticate', async (request) => {
    request.user = { riderId: '7' };
  });
  fastify.decorate('pg', {
    query: async (...args) => {
      calls.push(args);
      return { rowCount: 1, rows: [] };
    },
  });
  t.after(async () => {
    harness.restore();
    await fastify.close();
  });
  await fastify.register(harness.route);

  assert.equal((await fastify.inject({
    method: 'POST',
    url: '/ocds/refresh/cummulatives',
  })).statusCode, 400);
  assert.equal((await fastify.inject({
    method: 'POST',
    url: '/ocds/refresh/cummulatives',
    payload: { date: 'invalid' },
  })).statusCode, 400);

  const queued = await fastify.inject({
    method: 'POST',
    url: '/ocds/refresh/cummulatives',
    payload: { date: '2025-01-02' },
  });
  assert.equal(queued.statusCode, 202);
  assert.equal(JSON.parse(queued.body).cumulativesQueued, true);
  assert.equal(calls[0][1], 7);

  enqueueError = true;
  assert.equal((await fastify.inject({
    method: 'POST',
    url: '/ocds/refresh/cummulatives',
    payload: { date: '2025-01-02' },
  })).statusCode, 500);

  assert.equal((await fastify.inject({
    method: 'POST',
    url: '/ocds/reprocess/filename',
    payload: {},
  })).statusCode, 400);
  const processed = await fastify.inject({
    method: 'POST',
    url: '/ocds/reprocess/filename',
    payload: { filename: 'ride.json' },
  });
  assert.equal(processed.statusCode, 200);
  assert.equal(typeof calls.at(-1)[0].pg.query, 'function');
  assert.equal(calls.at(-1)[1], 'ride.json');
});
