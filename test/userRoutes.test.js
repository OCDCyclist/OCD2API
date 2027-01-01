const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');
const fastifyFactory = require('fastify');

const dbQueriesPaths = [require.resolve('../db/repositories/weights.ts'),require.resolve('../db/repositories/rides.ts'),require.resolve('../db/repositories/calculations.ts')];
const dbTagsPath = require.resolve('../db/dbTagQueries.ts');
const routePath = require.resolve('../routes/user.ts');
const childRoutePaths = [
  '../routes/user-weight.ts',
  '../routes/user-tags.ts',
  '../routes/user-training.ts',
  '../routes/user-settings.ts',
].map((path) => require.resolve(path));

function createHarness(overrides = {}) {
  const paths = [...dbQueriesPaths, dbTagsPath, ...childRoutePaths, routePath];
  const previous = new Map(paths.map((path) => [path, require.cache[path]]));
  const queryNames = [
    'upsertWeight',
    'getWeightTrackerData',
    'getWeightPeriodData',
    'getRiderPowerCurve',
    'calculatePowerCurveMultiple',
  ];
  const tagNames = ['getTags', 'addTag', 'removeTag', 'assignTags'];
  const mockModule = (path, names, defaults = {}) => {
    const mock = new Module(path, module);
    mock.filename = path;
    mock.loaded = true;
    mock.exports = Object.fromEntries(names.map((name) => [
      name,
      async (...args) => {
        if (overrides[name]) return overrides[name](...args);
        return defaults[name];
      },
    ]));
    require.cache[path] = mock;
  };
  for (const path of dbQueriesPaths) mockModule(path, queryNames, {
    upsertWeight: { rows: [{ weight: 70 }] },
    getWeightTrackerData: { rows: [] },
    getWeightPeriodData: [],
    getRiderPowerCurve: [],
    calculatePowerCurveMultiple: 0,
  });
  mockModule(dbTagsPath, tagNames, {
    getTags: [],
    addTag: { rows: [] },
    removeTag: { statusCode: 200 },
    assignTags: { rows: [] },
  });
  delete require.cache[routePath];
  for (const path of childRoutePaths) delete require.cache[path];
  const route = require(routePath);
  const fastify = fastifyFactory({ logger: false });
  let riderId = overrides.riderId ?? 7;
  const queryCalls = [];
  const clientCalls = [];
  const client = {
    query: async (...args) => {
      clientCalls.push(args);
      if (overrides.clientQuery) return overrides.clientQuery(...args);
      return { rows: [{ ridergoalid: 1 }], rowCount: 1 };
    },
    release: () => clientCalls.push(['release']),
  };
  fastify.decorate('pg', {
    query: async (...args) => {
      queryCalls.push(args);
      if (overrides.query) return overrides.query(...args);
      return { rows: [], rowCount: 0 };
    },
    connect: async () => client,
  });
  fastify.decorate('authenticate', async (request) => {
    request.user = { riderId };
  });

  return {
    fastify,
    route,
    queryCalls,
    clientCalls,
    setRiderId(value) { riderId = value; },
    restore() {
      for (const path of paths) {
        delete require.cache[path];
        const cachedModule = previous.get(path);
        if (cachedModule) require.cache[path] = cachedModule;
      }
    },
  };
}

test('handles weight, bike, zone, settings, and goal reads', async (t) => {
  let trackerRows = [{ weight: 70 }];
  let bikeRows = [];
  let settingRows = [{ property: 'FTP', propertyvalue: 250 }];
  let goalRows = [{ goalid: 0, week: 50 }];
  const harness = createHarness({
    getWeightTrackerData: async () => ({ rows: trackerRows }),
    getWeightPeriodData: async (_fastify, _rider, period) => [{ period }],
    query: async (query) => {
      const normalizedQuery = query.toLowerCase();
      if (normalizedQuery.includes('bikes where')) return { rows: bikeRows };
      if (normalizedQuery.includes('riderzones where')) return { rows: [{ zonetype: 'HR' }] };
      if (normalizedQuery.includes('riderpropertyvalues')) return { rows: settingRows };
      if (normalizedQuery.includes('ridergoals')) return { rows: goalRows };
      return { rows: [], rowCount: 0 };
    },
  });
  const originalError = console.error;
  console.error = () => {};
  t.after(async () => {
    console.error = originalError;
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  assert.deepEqual(JSON.parse((await harness.fastify.inject('/weighttracker')).body), { weight: 70 });
  trackerRows = [];
  assert.deepEqual(JSON.parse((await harness.fastify.inject('/weighttracker')).body), {});
  assert.deepEqual(JSON.parse((await harness.fastify.inject('/weight/month')).body), [{ period: 'month' }]);
  assert.deepEqual(JSON.parse((await harness.fastify.inject('/bikes')).body), []);
  bikeRows = [{ bikeid: 1, bikename: 'Road' }];
  assert.deepEqual(JSON.parse((await harness.fastify.inject('/bikes')).body), bikeRows);
  assert.deepEqual(JSON.parse((await harness.fastify.inject('/user/zones')).body), [{ zonetype: 'HR' }]);
  assert.deepEqual(JSON.parse((await harness.fastify.inject('/user/settings')).body), settingRows);
  assert.deepEqual(JSON.parse((await harness.fastify.inject('/user/goals')).body), goalRows);
});

test('validates and writes weights, tags, assignments, and settings', async (t) => {
  const calls = [];
  let settingRows = [{ property: 'FTP' }];
  const harness = createHarness({
    upsertWeight: async (...args) => {
      calls.push(['upsertWeight', ...args]);
      return { rows: [{ weight: args[2] }] };
    },
    getTags: async () => [{ name: 'commute' }],
    addTag: async (...args) => {
      calls.push(['addTag', ...args]);
      return { rows: [{ tagid: 2, name: args[2] }] };
    },
    assignTags: async (...args) => {
      calls.push(['assignTags', ...args]);
      return { rows: [{ success: true }] };
    },
    removeTag: async (...args) => {
      calls.push(['removeTag', ...args]);
      return { statusCode: 200 };
    },
    query: async (query, params) => {
      calls.push([query, params]);
      if (query.includes('INSERT INTO riderpropertyvalues')) return { rows: settingRows };
      return { rows: [{ property: 'FTP' }] };
    },
  });
  const originalError = console.error;
  console.error = () => {};
  t.after(async () => {
    console.error = originalError;
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  assert.equal((await harness.fastify.inject({
    method: 'POST', url: '/addWeight', payload: { date: '', weight: 70, bodyfatfraction: 0, bodyh2ofraction: 0 },
  })).statusCode, 400);
  assert.equal((await harness.fastify.inject({
    method: 'POST', url: '/addWeight', payload: { date: 'invalid', weight: 70, bodyfatfraction: 0, bodyh2ofraction: 0 },
  })).statusCode, 400);
  assert.equal((await harness.fastify.inject({
    method: 'POST', url: '/addWeight', payload: { date: '2025-01-02', weight: -1, bodyfatfraction: 0, bodyh2ofraction: 0 },
  })).statusCode, 400);
  assert.equal((await harness.fastify.inject({
    method: 'POST', url: '/addWeight', payload: { date: '2025-01-02', weight: 70, bodyfatfraction: 'bad', bodyh2ofraction: 0 },
  })).statusCode, 400);
  assert.equal((await harness.fastify.inject({
    method: 'POST', url: '/addWeight', payload: { date: '2025-01-02', weight: null, bodyfatfraction: 0, bodyh2ofraction: 0 },
  })).statusCode, 400);
  const weight = await harness.fastify.inject({
    method: 'POST',
    url: '/addWeight',
    payload: { date: '2025-01-02', weight: 70, bodyfatfraction: 0.2, bodyh2ofraction: 0.5 },
  });
  assert.equal(weight.statusCode, 200);
  assert.deepEqual(JSON.parse(weight.body), { weight: '2025-01-02' });

  assert.deepEqual(JSON.parse((await harness.fastify.inject('/user/tags')).body), [{ name: 'commute' }]);
  const addTag = await harness.fastify.inject({
    method: 'POST', url: '/user/addTag', payload: { name: 'commute', description: 'Daily ride' },
  });
  assert.equal(addTag.statusCode, 200);
  assert.deepEqual(JSON.parse(addTag.body), { tagid: 2, name: 'commute' });
  assert.equal((await harness.fastify.inject({
    method: 'POST', url: '/user/addTag', payload: { name: '', description: '' },
  })).statusCode, 400);
  for (const payload of [
    { name: null, description: '' },
    { name: 7, description: '' },
    { name: 'commute', description: 7 },
    { name: 'commute', description: null },
    { name: 'commute', description: 'x'.repeat(256) },
  ]) {
    assert.equal((await harness.fastify.inject({
      method: 'POST', url: '/user/addTag', payload,
    })).statusCode, 400);
  }

  const assignment = await harness.fastify.inject({
    method: 'POST',
    url: '/user/saveTagAssignments',
    payload: { locationId: 3, assignmentId: 4, tags: ['commute'] },
  });
  assert.equal(assignment.statusCode, 200);
  assert.deepEqual(JSON.parse(assignment.body), [{ success: true }]);
  assert.equal((await harness.fastify.inject({
    method: 'POST',
    url: '/user/saveTagAssignments',
    payload: { locationId: 3, assignmentId: 4, tags: [''] },
  })).statusCode, 400);
  for (const payload of [
    { locationId: 'bad', assignmentId: 4, tags: ['commute'] },
    { locationId: 3, assignmentId: 'bad', tags: ['commute'] },
    { locationId: 3, assignmentId: 4, tags: 'commute' },
  ]) {
    assert.equal((await harness.fastify.inject({
      method: 'POST', url: '/user/saveTagAssignments', payload,
    })).statusCode, 400);
  }
  harness.setRiderId('invalid');
  assert.equal((await harness.fastify.inject({
    method: 'POST',
    url: '/user/saveTagAssignments',
    payload: { locationId: 3, assignmentId: 4, tags: ['commute'] },
  })).statusCode, 400);
  harness.setRiderId(7);
  assert.equal((await harness.fastify.inject({
    method: 'DELETE', url: '/user/removeTag', payload: { name: 'commute' },
  })).statusCode, 200);
  for (const name of ['', 7, 'x'.repeat(31)]) {
    assert.equal((await harness.fastify.inject({
      method: 'DELETE', url: '/user/removeTag', payload: { name },
    })).statusCode, 400);
  }

  const stringSetting = await harness.fastify.inject({
    method: 'POST', url: '/user/addUserSettingValue', payload: { property: 'note', value: 'text' },
  });
  assert.equal(stringSetting.statusCode, 200);
  assert.equal(calls.at(-1)[1][2], null);
  const numericSetting = await harness.fastify.inject({
    method: 'POST', url: '/user/addUserSettingValue', payload: { property: 'FTP', value: '250' },
  });
  assert.equal(numericSetting.statusCode, 200);
  assert.equal(calls.at(-1)[1][2], 250);
  for (const value of [null, '']) {
    const stringValue = await harness.fastify.inject({
      method: 'POST', url: '/user/addUserSettingValue', payload: { property: 'note', value },
    });
    assert.equal(stringValue.statusCode, 200);
    assert.equal(calls.at(-1)[1][2], null);
  }
  settingRows = [];
  assert.equal((await harness.fastify.inject({
    method: 'POST', url: '/user/addUserSettingValue', payload: { property: 'note', value: '' },
  })).statusCode, 200);
});

test('validates rider goals and rolls back failed transactional writes', async (t) => {
  const harness = createHarness({
    clientQuery: async (query) => {
      if (query.includes('INSERT INTO ridergoals')) throw new Error('write failed');
      return { rows: [] };
    },
  });
  const originalError = console.error;
  console.error = () => {};
  t.after(async () => {
    console.error = originalError;
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  const validGoal = { ridergoalid: 0, goalid: 1, week: 2, month: 3, year: 2025 };
  for (const field of ['goalid', 'week', 'month', 'year']) {
    const invalidGoal = { ...validGoal, [field]: -1 };
    assert.equal((await harness.fastify.inject({
      method: 'POST', url: '/user/addUpdateGoal', payload: invalidGoal,
    })).statusCode, 400, field);
  }
  assert.equal((await harness.fastify.inject({
    method: 'POST',
    url: '/user/addUpdateGoal',
    payload: validGoal,
  })).statusCode, 500);
  assert.ok(harness.clientCalls.some(([query]) => query === 'ROLLBACK'));
  assert.ok(harness.clientCalls.some(([query]) => query === 'release'));
});

test('refreshes power curves and persists rider goals transactionally', async (t) => {
  let rideRows = [{ rideid: 1 }, { rideid: 2 }];
  const harness = createHarness({
    getRiderPowerCurve: async () => [{ duration_seconds: 30, max_power_watts: 300 }],
    calculatePowerCurveMultiple: async (_fastify, _rider, rideIds) => rideIds.length,
    query: async (query) => {
      if (query.includes('EXTRACT(YEAR')) return { rows: rideRows };
      return { rows: [] };
    },
  });
  t.after(async () => {
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  assert.deepEqual(JSON.parse((await harness.fastify.inject('/user/powercurve')).body), [
    { duration_seconds: 30, max_power_watts: 300 },
  ]);
  const refreshed = await harness.fastify.inject('/user/powercurve/2024');
  assert.equal(refreshed.statusCode, 200);
  assert.match(refreshed.body, /updated with 2/);
  rideRows = [];
  assert.equal((await harness.fastify.inject('/user/powercurve/2024')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/user/powercurve/1800')).statusCode, 400);

  for (const ridergoalid of [0, 5]) {
    const response = await harness.fastify.inject({
      method: 'POST',
      url: '/user/addUpdateGoal',
      payload: { ridergoalid, goalid: 1, week: 2, month: 3, year: 2025 },
    });
    assert.equal(response.statusCode, 200);
  }
  assert.equal(harness.clientCalls[0][0], 'BEGIN');
  assert.ok(harness.clientCalls.some(([query]) => query.includes('INSERT INTO ridergoals')));
  assert.ok(harness.clientCalls.some(([query]) => query.includes('UPDATE ridergoals')));
  assert.equal(harness.clientCalls.filter(([query]) => query === 'COMMIT').length, 2);
  assert.equal(harness.clientCalls.filter(([query]) => query === 'release').length, 2);
});

test('returns error responses when user database operations fail', async (t) => {
  const harness = createHarness({
    getWeightTrackerData: async () => { throw new Error('offline'); },
    getWeightPeriodData: async () => { throw new Error('offline'); },
    getTags: async () => { throw new Error('offline'); },
    addTag: async () => { throw new Error('offline'); },
    assignTags: async () => { throw new Error('offline'); },
    removeTag: async () => { throw new Error('offline'); },
    getRiderPowerCurve: async () => { throw new Error('offline'); },
    query: async () => { throw new Error('offline'); },
    clientQuery: async () => { throw new Error('offline'); },
  });
  const originalError = console.error;
  console.error = () => {};
  t.after(async () => {
    console.error = originalError;
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  assert.equal((await harness.fastify.inject('/weighttracker')).statusCode, 500);
  assert.equal((await harness.fastify.inject('/weight/week')).statusCode, 500);
  assert.equal((await harness.fastify.inject('/bikes')).statusCode, 500);
  assert.equal((await harness.fastify.inject('/user/tags')).statusCode, 500);
  assert.equal((await harness.fastify.inject({
    method: 'POST', url: '/user/addTag', payload: { name: 'commute', description: 'Daily ride' },
  })).statusCode, 500);
  assert.equal((await harness.fastify.inject({
    method: 'POST',
    url: '/user/saveTagAssignments',
    payload: { locationId: 3, assignmentId: 4, tags: ['commute'] },
  })).statusCode, 500);
  assert.equal((await harness.fastify.inject({
    method: 'DELETE', url: '/user/removeTag', payload: { name: 'commute' },
  })).statusCode, 500);
  assert.equal((await harness.fastify.inject('/user/zones')).statusCode, 500);
  assert.equal((await harness.fastify.inject('/user/powercurve')).statusCode, 500);
  assert.equal((await harness.fastify.inject('/user/powercurve/2024')).statusCode, 500);
  assert.equal((await harness.fastify.inject('/user/settings')).statusCode, 500);
  assert.equal((await harness.fastify.inject('/user/goals')).statusCode, 500);
});
