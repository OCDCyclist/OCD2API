const assert = require('node:assert/strict');
const test = require('node:test');
const bcrypt = require('bcrypt');
const fastifyFactory = require('fastify');
const ridersRoutes = require('../routes/riders.ts');

function createFastify(query) {
  const fastify = fastifyFactory({ logger: false });
  fastify.decorate('pg', { query });
  fastify.decorate('jwt', {
    sign: (payload, options) => `${payload.riderId}:${payload.username}:${options.expiresIn}`,
  });
  fastify.decorate('authenticate', async (request) => {
    request.user = { riderId: 7 };
  });
  return fastify;
}

test('registers riders with trimmed input, duplicate checks, and handled database errors', async (t) => {
  const originalHash = bcrypt.hash;
  const originalError = console.error;
  bcrypt.hash = async (password) => `hash:${password}`;
  console.error = () => {};
  t.after(() => {
    bcrypt.hash = originalHash;
    console.error = originalError;
  });

  let duplicate = false;
  let failInsert = false;
  const calls = [];
  const fastify = createFastify(async (query, values) => {
    calls.push([query, values]);
    if (failInsert) throw new Error('offline');
    if (query.includes('SELECT riderid')) {
      return { rows: duplicate ? [{ riderid: 1 }] : [] };
    }
    return { rows: [{ riderid: 2, username: 'rider', email: 'rider@example.com' }] };
  });
  t.after(() => fastify.close());
  await fastify.register(ridersRoutes);

  const register = (payload) => fastify.inject({
    method: 'POST',
    url: '/riders/register',
    payload,
  });

  assert.equal((await register({ username: 'short', email: 'a@b.co', password: 'password1' })).statusCode, 400);
  assert.equal((await register({ username: 'rider name', email: 'rider@example.com', password: 'password1' })).statusCode, 201);
  assert.deepEqual(calls[0][1], ['rider name', 'rider@example.com']);
  assert.deepEqual(calls[1][1], ['rider name', 'rider@example.com', 'hash:password1']);

  duplicate = true;
  const conflict = await register({ username: 'rider name', email: 'rider@example.com', password: 'password1' });
  assert.equal(conflict.statusCode, 400);
  assert.match(conflict.body, /already exists/);

  duplicate = false;
  failInsert = true;
  const failed = await register({ username: 'rider name', email: 'rider@example.com', password: 'password1' });
  assert.equal(failed.statusCode, 500);
});

test('authenticates riders and returns errors for missing users, wrong passwords, and database failures', async (t) => {
  const originalCompare = bcrypt.compare;
  const originalError = console.error;
  bcrypt.compare = async (password, hash) => hash === `hash:${password}`;
  console.error = () => {};
  t.after(() => {
    bcrypt.compare = originalCompare;
    console.error = originalError;
  });

  let queryError = false;
  let user = { riderid: 7, username: 'rider', password: 'hash:password1' };
  const fastify = createFastify(async () => {
    if (queryError) throw new Error('offline');
    return { rows: user ? [user] : [] };
  });
  t.after(() => fastify.close());
  await fastify.register(ridersRoutes);
  const login = (payload) => fastify.inject({
    method: 'POST',
    url: '/riders/login',
    payload,
  });

  assert.equal((await login({ username: '', password: 'password1' })).statusCode, 400);
  const success = await login({ username: 'rider', password: 'password1' });
  assert.equal(success.statusCode, 200);
  assert.equal(JSON.parse(success.body).token, '7:rider:72h');
  assert.equal((await login({ username: 'rider', password: 'incorrect' })).statusCode, 401);

  user = null;
  assert.equal((await login({ username: 'missing', password: 'password1' })).statusCode, 401);

  queryError = true;
  assert.equal((await login({ username: 'rider', password: 'password1' })).statusCode, 500);
});

test('validates password changes and updates a password after verifying the old one', async (t) => {
  const originalCompare = bcrypt.compare;
  const originalHash = bcrypt.hash;
  const originalError = console.error;
  bcrypt.compare = async (password) => password === 'old-password';
  bcrypt.hash = async (password) => `hash:${password}`;
  console.error = () => {};
  t.after(() => {
    bcrypt.compare = originalCompare;
    bcrypt.hash = originalHash;
    console.error = originalError;
  });

  let rows = [{ riderid: 7, username: 'rider', password: 'hash:old-password' }];
  let queryError = false;
  const calls = [];
  const fastify = createFastify(async (query, values) => {
    calls.push([query, values]);
    if (queryError) throw new Error('offline');
    if (query.includes('SELECT')) return { rows };
    return { rows: [{ riderid: 7 }] };
  });
  t.after(() => fastify.close());
  await fastify.register(ridersRoutes);
  const update = (payload) => fastify.inject({
    method: 'PUT',
    url: '/riders/7/password',
    payload,
  });

  assert.equal((await update({ oldPassword: '', newPassword: 'new-password' })).statusCode, 400);
  assert.equal((await update({ oldPassword: 'old-password', newPassword: 'short' })).statusCode, 400);
  assert.equal((await update({ oldPassword: 'old-password', newPassword: 'old-password' })).statusCode, 400);
  assert.equal((await update({ oldPassword: 'wrong-password', newPassword: 'new-password' })).statusCode, 401);

  const success = await update({ oldPassword: 'old-password', newPassword: 'new-password' });
  assert.equal(success.statusCode, 200);
  assert.match(calls.at(-1)[0], /UPDATE riders/);
  assert.deepEqual(calls.at(-1)[1], ['hash:new-password', 7]);

  rows = [];
  assert.equal((await update({ oldPassword: 'old-password', newPassword: 'new-password' })).statusCode, 401);
  rows = [{ riderid: 7, username: 'rider', password: 'hash:old-password' }];
  queryError = true;
  assert.equal((await update({ oldPassword: 'old-password', newPassword: 'new-password' })).statusCode, 500);
});
