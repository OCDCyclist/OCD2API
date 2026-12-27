const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');
const fastifyFactory = require('fastify');

const dbQueriesPaths = [require.resolve('../db/repositories/dashboard.ts'),require.resolve('../db/repositories/reference.ts')];
const dashboardPath = require.resolve('../routes/dashboard.ts');
const referencePath = require.resolve('../routes/reference.ts');

function mockQueries(overrides = {}) {
  const previousQueries = new Map(dbQueriesPaths.map((path) => [path, require.cache[path]]));
  const queries = {
    getDashboard: async (...args) => overrides.getDashboard(...args),
    getReferencePowerLevels: async (...args) => overrides.getReferencePowerLevels(...args),
  };
  const mockedQueries = new Module(dbQueriesPaths[0], module);
  mockedQueries.filename = dbQueriesPaths[0];
  mockedQueries.loaded = true;
  mockedQueries.exports = queries;
  for (const path of dbQueriesPaths) require.cache[path] = mockedQueries;
  delete require.cache[dashboardPath];
  delete require.cache[referencePath];

  return {
    restore() {
      delete require.cache[dashboardPath];
      delete require.cache[referencePath];
      for (const path of dbQueriesPaths) {
        delete require.cache[path];
        const previous = previousQueries.get(path);
        if (previous) require.cache[path] = previous;
      }
    },
  };
}

test('serves the authenticated access-check route', async () => {
  const checkRoutes = require('../routes/check.ts');
  const fastify = fastifyFactory({ logger: false });
  fastify.decorate('authenticate', async () => {});
  await fastify.register(checkRoutes);
  try {
    const response = await fastify.inject({ method: 'GET', url: '/checkAccess' });
    assert.equal(response.statusCode, 200);
    assert.equal(response.body, 'Access is verified');
  } finally {
    await fastify.close();
  }
});

test('validates dashboard rider IDs and handles successful and failed queries', async (t) => {
  let riderId = 'not-a-number';
  let failQuery = false;
  const harness = mockQueries({
    getDashboard: async () => {
      if (failQuery) throw new Error('db unavailable');
      return { totalRides: 3 };
    },
    getReferencePowerLevels: async () => [],
  });
  const originalError = console.error;
  console.error = () => {};
  const fastify = fastifyFactory({ logger: false });
  fastify.decorate('authenticate', async (request) => {
    request.user = { riderId };
  });
  t.after(async () => {
    console.error = originalError;
    harness.restore();
    await fastify.close();
  });
  await fastify.register(require(dashboardPath));

  const invalid = await fastify.inject({ method: 'GET', url: '/dashboard/riderSummary' });
  assert.equal(invalid.statusCode, 400);

  riderId = '7';
  const success = await fastify.inject({ method: 'GET', url: '/dashboard/riderSummary' });
  assert.equal(success.statusCode, 200);
  assert.deepEqual(JSON.parse(success.body), { totalRides: 3 });

  failQuery = true;
  const failure = await fastify.inject({ method: 'GET', url: '/dashboard/riderSummary' });
  assert.equal(failure.statusCode, 500);
  assert.deepEqual(JSON.parse(failure.body), { error: 'Database error' });
});

test('validates reference rider IDs and normalizes non-array query results', async (t) => {
  let riderId = 'not-a-number';
  let result = { unexpected: true };
  const harness = mockQueries({
    getDashboard: async () => null,
    getReferencePowerLevels: async () => result,
  });
  const originalError = console.error;
  console.error = () => {};
  const fastify = fastifyFactory({ logger: false });
  fastify.decorate('authenticate', async (request) => {
    request.user = { riderId };
  });
  t.after(async () => {
    console.error = originalError;
    harness.restore();
    await fastify.close();
  });
  await fastify.register(require(referencePath));

  const invalid = await fastify.inject({ method: 'GET', url: '/reference/categoryLevels' });
  assert.equal(invalid.statusCode, 400);

  riderId = '12';
  const normalized = await fastify.inject({ method: 'GET', url: '/reference/categoryLevels' });
  assert.equal(normalized.statusCode, 200);
  assert.deepEqual(JSON.parse(normalized.body), []);

  result = [{ level: 1 }];
  const success = await fastify.inject({ method: 'GET', url: '/reference/categoryLevels' });
  assert.deepEqual(JSON.parse(success.body), [{ level: 1 }]);
});
