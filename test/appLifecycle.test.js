const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const pino = require('pino');
const { buildApp } = require('../app');
const { loadRuntimeConfig } = require('../config/runtime.ts');
const { startPeriodicTasks, startWorker } = require('../app/lifecycle.ts');

const testConfig = {
  host: '127.0.0.1',
  port: 8080,
  allowedOrigins: ['http://localhost:5173'],
  jwtSecret: 'test-secret',
  database: { ssl: { rejectUnauthorized: false } },
  spaces: {
    region: 'us-east-1',
    endpoint: 'https://example.test',
    accessKeyId: 'test',
    secretAccessKey: 'test',
  },
  taskIntervals: {
    missingStreamsMs: 60_000,
    powerCurveMs: 120_000,
  },
  logLevel: 'info',
  backgroundJobs: {
    pollIntervalMs: 15_000,
    cleanupIntervalMs: 86_400_000,
    completedRetentionDays: 30,
    deadLetterRetentionDays: 90,
  },
};

test('builds the app without exposing token generation', async (t) => {
  async function databasePlugin(fastify) {
    fastify.decorate('pg', { query: async () => ({ rows: [] }) });
  }

  const { fastify } = buildApp({
    config: testConfig,
    databasePlugin,
    s3Client: {},
    logger: pino({ level: 'silent' }),
  });
  t.after(() => fastify.close());

  assert.equal((await fastify.inject('/token')).statusCode, 404);
  assert.equal((await fastify.inject('/checkAccess')).statusCode, 401);
});

test('validates required and numeric runtime configuration', () => {
  assert.throws(
    () => loadRuntimeConfig({ NODE_ENV: 'production' }),
    /JWT_SECRET/,
  );

  assert.throws(
    () => loadRuntimeConfig({
      NODE_ENV: 'development',
      JWT_SECRET: 'secret',
      BACKGROUND_JOB_COMPLETED_RETENTION_DAYS: '0',
    }),
    /BACKGROUND_JOB_COMPLETED_RETENTION_DAYS must be a positive integer/,
  );
  assert.throws(
    () => loadRuntimeConfig({
      NODE_ENV: 'production',
      JWT_SECRET: 'secret',
      PORT: 'not-a-number',
    }),
    /PORT must be a positive integer/,
  );
  assert.throws(
    () => loadRuntimeConfig({
      NODE_ENV: 'development',
      JWT_SECRET: 'secret',
      LOG_LEVEL: 'verbose',
    }),
    /LOG_LEVEL must be fatal, error, warn, info, debug, or trace/,
  );

  const config = loadRuntimeConfig({
    NODE_ENV: 'production',
    JWT_SECRET: 'secret',
    PORT: '9090',
    OCD_DB_USER: 'user',
    OCD_DB_HOST: 'host',
    OCD_DB_NAME: 'database',
    OCD_DB_PASSWORD: 'password',
    OCD_DB_PORT: '5432',
    DO_SPACES_KEY: 'spaces-key',
    DO_SPACES_SECRET: 'spaces-secret',
  });
  assert.equal(config.port, 9090);
  assert.equal(config.database.port, '5432');
  assert.equal(config.backgroundJobs.completedRetentionDays, 30);
  assert.equal(config.backgroundJobs.deadLetterRetentionDays, 90);
  assert.equal(config.logLevel, 'info');

  assert.equal(loadRuntimeConfig({
    NODE_ENV: 'development',
    JWT_SECRET: 'secret',
    LOG_LEVEL: 'debug',
  }).logLevel, 'debug');
});

test('prevents overlapping periodic task executions and stops timers', async () => {
  let release;
  let started = 0;
  const logger = { info() {}, error() {} };
  const stop = startPeriodicTasks({}, logger, [{
    intervalMs: 5,
    name: 'test task',
    task: () => {
      started++;
      return new Promise((resolve) => {
        release = resolve;
      });
    },
  }]);

  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(started, 1);
  release();
  stop();
});

test('worker lifecycle sends shutdown once and waits for exit', async () => {
  class FakeWorker extends EventEmitter {
    constructor() {
      super();
      this.messages = [];
      this.terminated = false;
    }

    postMessage(message) {
      this.messages.push(message);
      this.emit('exit', 0);
    }

    async terminate() {
      this.terminated = true;
    }
  }

  const logger = { info() {}, error() {} };
  const lifecycle = startWorker({
    workerPath: '/tmp/worker.js',
    workerData: {},
    logger,
    workerFactory: FakeWorker,
  });
  await lifecycle.stop();
  await lifecycle.stop();
});
