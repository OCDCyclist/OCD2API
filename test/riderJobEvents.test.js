const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const {
  STALE_AFTER_MS,
  createRiderJobEventHub,
  formatSseEvent,
  getRiderJobStatus,
} = require('../services/rider-job-events.ts');

test('formats concise rider job status events and stale window', async () => {
  const fastify = {
    pg: {
      async query(sql, values) {
        assert.match(sql, /WHERE rider_id = \$1/);
        assert.deepEqual(values, [7]);
        return {
          rows: [
            { category: 'rides', pending: '1', running: '0', retrying: '0', total: '1' },
            { category: 'segments', pending: '0', running: '1', retrying: '1', total: '2' },
          ],
        };
      },
    },
  };

  const status = await getRiderJobStatus(fastify, 7);
  assert.equal(status.active, true);
  assert.equal(status.staleAfterMs, STALE_AFTER_MS);
  assert.deepEqual(status.categories, [
    { category: 'rides', pending: 1, running: 0, retrying: 0, total: 1 },
    { category: 'segments', pending: 0, running: 1, retrying: 1, total: 2 },
  ]);
  assert.match(formatSseEvent('job-status', status, 42), /^id: 42\nevent: job-status\ndata: /);
});

test('returns an inactive summary when no rider jobs remain', async () => {
  const status = await getRiderJobStatus({
    pg: { query: async () => ({ rows: [] }) },
  }, 7);

  assert.deepEqual(status.categories, []);
  assert.equal(status.active, false);
});

test('deduplicates subscriptions and refreshes only the subscribed rider', async () => {
  const queries = [];
  const fastify = {
    log: { error() {} },
    pg: {
      async query(sql, values) {
        queries.push([sql, values]);
        return { rows: [] };
      },
    },
  };
  const hub = createRiderJobEventHub(fastify);
  const updates = [];
  const unsubscribe = hub.subscribe(7, (status) => updates.push(status));

  await hub.refresh(7);
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(queries.map(([, values]) => values), [[7]]);
  assert.equal(updates.length, 1);
  unsubscribe();
  await hub.refresh(7);
  assert.equal(updates.length, 1);
  await hub.stop();
});

test('starts a listener and fans PostgreSQL notifications to matching riders', async () => {
  class FakeClient extends EventEmitter {
    constructor() {
      super();
      this.queries = [];
      this.released = false;
    }

    async query(sql) {
      this.queries.push(sql);
    }

    release() {
      this.released = true;
    }
  }

  const listener = new FakeClient();
  const statusQueries = [];
  const loggedErrors = [];
  const fastify = {
    log: {
      error(fields) {
        loggedErrors.push(fields);
      },
      info() {},
    },
    pg: {
      async connect() {
        return listener;
      },
      async query(sql, values) {
        statusQueries.push(values);
        return { rows: [] };
      },
    },
  };
  const hub = createRiderJobEventHub(fastify);
  const updates = [];
  hub.subscribe(7, (status) => updates.push(status));
  hub.start();
  await new Promise((resolve) => setImmediate(resolve));

  listener.emit('notification', { payload: JSON.stringify({ riderId: 7 }) });
  await new Promise((resolve) => setImmediate(resolve));

  assert.deepEqual(listener.queries, ['LISTEN ocd_rider_job_changes']);
  assert.deepEqual(statusQueries, [[7], [7]]);
  assert.equal(updates.length, 2);
  listener.emit('notification', { payload: 'not-json' });
  fastify.pg.query = async () => {
    throw new Error('status unavailable');
  };
  await hub.refresh(7);
  listener.emit('error', new Error('listener disconnected'));
  await hub.stop();
  assert.equal(listener.released, true);
  assert.equal(loggedErrors.length, 3);
});

test('retries notification listener setup when the pool is unavailable', async () => {
  const loggedErrors = [];
  const hub = createRiderJobEventHub({
    log: { error: (fields) => loggedErrors.push(fields), info() {} },
    pg: {
      async connect() {
        throw new Error('database unavailable');
      },
      async query() {
        return { rows: [] };
      },
    },
  });

  hub.start();
  await new Promise((resolve) => setImmediate(resolve));
  await hub.stop();

  assert.match(loggedErrors[0].err.message, /database unavailable/);
});

test('stops and releases a live notification listener', async () => {
  const listener = new EventEmitter();
  listener.query = async () => {};
  listener.release = () => {
    listener.released = true;
  };
  const hub = createRiderJobEventHub({
    log: { error() {}, info() {} },
    pg: {
      async connect() {
        return listener;
      },
      async query() {
        return { rows: [] };
      },
    },
  });

  hub.start();
  await new Promise((resolve) => setImmediate(resolve));
  await hub.stop();

  assert.equal(listener.released, true);
});

test('releases a listener that connects during shutdown', async () => {
  let resolveConnection;
  const listener = new EventEmitter();
  listener.query = async () => {};
  listener.release = () => {
    listener.released = true;
  };
  const hub = createRiderJobEventHub({
    log: { error() {}, info() {} },
    pg: {
      connect: () => new Promise((resolve) => {
        resolveConnection = resolve;
      }),
      async query() {
        return { rows: [] };
      },
    },
  });

  hub.start();
  await hub.stop();
  resolveConnection(listener);
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(listener.released, true);
});

test('SSE route authenticates the rider and cleans up an open stream', async () => {
  let handler;
  let heartbeat;
  const unsubscribeCalls = [];
  let subscriber;
  const fastify = {
    authenticate() {},
    get(path, options, routeHandler) {
      assert.equal(path, '/rider/jobs/events');
      assert.deepEqual(options.preValidation, [fastify.authenticate]);
      handler = routeHandler;
    },
    riderJobEvents: {
      subscribe(riderId, callback) {
        assert.equal(riderId, 7);
        subscriber = callback;
        return () => unsubscribeCalls.push(riderId);
      },
    },
  };
  await require('../routes/rider-job-events.ts')(fastify);

  const writes = [];
  const requestRaw = new EventEmitter();
  const replyRaw = new EventEmitter();
  replyRaw.destroyed = false;
  replyRaw.write = (value) => writes.push(value);
  replyRaw.setHeader = (name, value) => {
    replyRaw[name] = value;
  };
  replyRaw.flushHeaders = () => {};
  const invalidReply = {
    code(status) {
      this.statusCode = status;
      return this;
    },
    send(body) {
      this.body = body;
      return this;
    },
  };
  await handler({ user: { riderId: 'invalid' }, raw: requestRaw }, invalidReply);
  assert.equal(invalidReply.statusCode, 400);
  assert.deepEqual(invalidReply.body, { error: 'Invalid or missing riderId' });

  const reply = {
    raw: replyRaw,
    hijack() {},
    code() {
      return this;
    },
    send() {
      throw new Error('stream should not send a normal response');
    },
  };

  const originalSetInterval = global.setInterval;
  const originalClearInterval = global.clearInterval;
  global.setInterval = (callback) => {
    heartbeat = callback;
    return { unref() {} };
  };
  global.clearInterval = () => {};
  await handler({ user: { riderId: 7 }, raw: requestRaw }, reply);
  subscriber({ active: false, categories: [], generatedAt: 'now', staleAfterMs: STALE_AFTER_MS });
  heartbeat();
  assert.match(writes.join(''), /^retry: 5000/);
  assert.match(writes.join(''), /event: job-status/);
  assert.match(writes.join(''), /: heartbeat/);
  requestRaw.emit('close');
  global.setInterval = originalSetInterval;
  global.clearInterval = originalClearInterval;
  assert.deepEqual(unsubscribeCalls, [7]);
});

test('migration adds indexed rider metadata and state notifications', async () => {
  const fs = require('node:fs/promises');
  const sql = await fs.readFile(
    require.resolve('../db/migrations/20270101_rider_job_events.sql'),
    'utf8',
  );

  assert.match(sql, /ADD COLUMN IF NOT EXISTS rider_id integer/);
  assert.match(sql, /background_jobs_rider_active_idx/);
  assert.match(sql, /pg_notify\(\s*'ocd_rider_job_changes'/);
  assert.match(sql, /AFTER INSERT OR UPDATE OF status, rider_id/);
  assert.doesNotMatch(sql, /payload ->> 'riderId'.*background_jobs/);
});
