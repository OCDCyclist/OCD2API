const assert = require('node:assert/strict');
const test = require('node:test');
const Fastify = require('fastify');
const { types } = require('pg');
const dbConnector = require('../db/db');

test('registers a shared pool and PostgreSQL numeric parsers, then closes the pool', async (t) => {
  const originalEnv = {
    OCD_DB_USER: process.env.OCD_DB_USER,
    OCD_DB_HOST: process.env.OCD_DB_HOST,
    OCD_DB_NAME: process.env.OCD_DB_NAME,
    OCD_DB_PASSWORD: process.env.OCD_DB_PASSWORD,
    OCD_DB_PORT: process.env.OCD_DB_PORT,
  };
  t.after(() => {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  process.env.OCD_DB_USER = 'test-user';
  process.env.OCD_DB_HOST = 'localhost';
  process.env.OCD_DB_NAME = 'test-db';
  process.env.OCD_DB_PASSWORD = 'test-password';
  process.env.OCD_DB_PORT = '5432';

  const fastify = Fastify({ logger: false });
  await fastify.register(dbConnector);
  await fastify.ready();
  assert.equal(typeof fastify.pg.query, 'function');
  assert.equal(types.getTypeParser(23)('42'), 42);
  assert.equal(types.getTypeParser(20)('9007199254740991'), 9007199254740991);
  assert.equal(types.getTypeParser(1700)('12.5'), 12.5);
  await fastify.close();
});
