const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');
const fastifyFactory = require('fastify');

const dbQueriesPaths = [require.resolve('../db/repositories/segments.ts')];
const routePath = require.resolve('../routes/segments.ts');

function installQueries(overrides) {
  const previousQueries = new Map(dbQueriesPaths.map((path) => [path, require.cache[path]]));
  const mocked = new Module(dbQueriesPaths[0], module);
  mocked.filename = dbQueriesPaths[0];
  mocked.loaded = true;
  mocked.exports = overrides;
  for (const path of dbQueriesPaths) require.cache[path] = mocked;
  delete require.cache[routePath];
  return () => {
    delete require.cache[routePath];
    for (const path of dbQueriesPaths) {
      delete require.cache[path];
      const previous = previousQueries.get(path);
      if (previous) require.cache[path] = previous;
    }
  };
}

test('serves segment queries and validates rider and segment IDs', async (t) => {
  let riderId = 'bad';
  let responseValue = [{ id: 1 }];
  let failQuery;
  const queryCalls = [];
  const restoreQueries = installQueries(Object.fromEntries([
    'getStarredSegments',
    'getSegmentEfforts',
    'getSegmentEffortsByDOW',
    'getSegmentEffortsByMonth',
  ].map((name) => [name, async (...args) => {
    queryCalls.push([name, ...args]);
    if (failQuery === name) throw new Error('db error');
    return responseValue;
  }])));
  const originalError = console.error;
  console.error = () => {};
  const fastify = fastifyFactory({ logger: false });
  fastify.decorate('authenticate', async (request) => {
    request.user = { riderId };
  });
  t.after(async () => {
    console.error = originalError;
    restoreQueries();
    await fastify.close();
  });
  await fastify.register(require(routePath));

  assert.equal((await fastify.inject('/segment/starred')).statusCode, 400);
  assert.equal((await fastify.inject('/segment/byDOW')).statusCode, 400);
  assert.equal((await fastify.inject('/segment/byMonth')).statusCode, 400);
  assert.equal((await fastify.inject('/segment/efforts/1')).statusCode, 400);

  riderId = '7';
  assert.equal((await fastify.inject('/segment/efforts/bad')).statusCode, 400);
  for (const url of [
    '/segment/starred',
    '/segment/efforts/42',
    '/segment/byDOW',
    '/segment/byMonth',
  ]) {
    const response = await fastify.inject(url);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), responseValue);
  }

  responseValue = null;
  assert.deepEqual(
    JSON.parse((await fastify.inject('/segment/starred')).body),
    []
  );

  failQuery = 'getSegmentEfforts';
  const failure = await fastify.inject('/segment/efforts/42');
  assert.equal(failure.statusCode, 500);
  assert.deepEqual(JSON.parse(failure.body), {
    error: 'Database error for segment efforts',
  });
  assert.ok(queryCalls.some(([name]) => name === 'getSegmentEffortsByMonth'));
});
