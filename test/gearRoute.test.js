const assert = require('node:assert/strict');
const test = require('node:test');
const fastifyFactory = require('fastify');
const gearRoutes = require('../routes/gear.ts');

function createFastify(riderId, pg) {
  const fastify = fastifyFactory({ logger: false });
  fastify.decorate('authenticate', async (request) => {
    request.user = { riderId: typeof riderId === 'function' ? riderId() : riderId };
  });
  fastify.decorate('pg', pg);
  return fastify;
}

test('lists bikes and returns an empty list or database error appropriately', async (t) => {
  let riderId = 'bad';
  let queryError;
  let rows = [];
  const queries = [];
  const fastify = createFastify(() => riderId, {
    query: async (...args) => {
      queries.push(args);
      if (queryError) throw queryError;
      return { rows };
    },
  });
  const originalError = console.error;
  console.error = () => {};
  t.after(async () => {
    console.error = originalError;
    await fastify.close();
  });
  await fastify.register(gearRoutes);

  assert.equal((await fastify.inject('/gear/bikes')).statusCode, 400);
  riderId = '7';

  const empty = await fastify.inject('/gear/bikes');
  assert.equal(empty.statusCode, 200);
  assert.deepEqual(JSON.parse(empty.body), []);

  rows = [{ bikeid: 3, bikename: 'Road' }];
  assert.deepEqual(JSON.parse((await fastify.inject('/gear/bikes')).body), rows);
  assert.deepEqual(queries[0][1], [7]);

  queryError = new Error('query failed');
  const failed = await fastify.inject('/gear/bikes');
  assert.equal(failed.statusCode, 500);
  assert.deepEqual(JSON.parse(failed.body), { error: 'Database error get_rider_bikes' });
});

test('validates bike input and inserts new bikes in a transaction', async (t) => {
  let riderId = '7';
  const queries = [];
  let failAt;
  const client = {
    query: async (sql, params) => {
      queries.push([sql, params]);
      if (queries.length === failAt) throw new Error('write failed');
      return { rows: [{ bikeid: 12, bikename: 'Road' }] };
    },
    release: () => queries.push(['release']),
  };
  const fastify = createFastify(() => riderId, {
    connect: async () => client,
  });
  t.after(() => fastify.close());
  await fastify.register(gearRoutes);

  const post = (body) => fastify.inject({
    method: 'POST',
    url: '/gear/addUpdateBike',
    payload: body,
  });
  const validBike = {
    bikeid: 0,
    bikename: 'Road',
    brand: 'Brand',
    make: 'Model',
    isdefault: false,
    retired: false,
  };

  riderId = 'bad';
  assert.equal((await post(validBike)).statusCode, 400);
  riderId = '7';
  for (const body of [
    { ...validBike, bikeid: '0' },
    { ...validBike, bikename: ' ' },
    { ...validBike, brand: null },
    { ...validBike, make: null },
    { ...validBike, isdefault: 'true' },
    { ...validBike, retired: 0 },
    { ...validBike, stravaname: 42 },
    { ...validBike, stravaid: 42 },
  ]) {
    assert.equal((await post(body)).statusCode, 400);
  }

  const success = await post(validBike);
  assert.equal(success.statusCode, 200);
  assert.deepEqual(JSON.parse(success.body), { bikeid: 12, bikename: 'Road' });
  assert.equal(queries[0][0], 'BEGIN');
  assert.match(queries[1][0], /INSERT INTO bikes/);
  assert.equal(queries[2][0], 'COMMIT');
  assert.equal(queries[3][0], 'release');
});

test('clears defaults for updates and rolls back failed writes', async (t) => {
  let failAt = 3;
  const queries = [];
  const client = {
    query: async (sql, params) => {
      queries.push([sql, params]);
      if (queries.length === failAt) throw new Error('write failed');
      return { rows: [{ bikeid: 5 }] };
    },
    release: () => queries.push(['release']),
  };
  const fastify = createFastify('7', { connect: async () => client });
  await fastify.register(gearRoutes);
  t.after(() => fastify.close());

  const payload = {
    bikeid: 5,
    bikename: 'Road',
    brand: 'Brand',
    make: 'Model',
    isdefault: true,
    retired: false,
  };
  const update = await fastify.inject({
    method: 'POST',
    url: '/gear/addUpdateBike',
    payload,
  });
  assert.equal(update.statusCode, 500);
  assert.equal(queries[0][0], 'BEGIN');
  assert.match(queries[1][0], /SET isdefault = 0/);
  assert.equal(queries[3][0], 'ROLLBACK');
  assert.equal(queries[4][0], 'release');
  assert.match(queries[2][0], /UPDATE bikes/);
  failAt = 100;
});
