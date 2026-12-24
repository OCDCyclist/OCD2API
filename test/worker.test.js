const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { processRideFile, startWorker, watchForFiles } = require('../worker/worker');

function createFilesystem(files = {}) {
  const renames = [];
  return {
    renames,
    async readdir() {
      return Object.keys(files);
    },
    async stat(filePath) {
      const file = filePath.split('/').at(-1);
      return { isFile: () => files[file] !== 'directory' };
    },
    async readFile(filePath) {
      const file = filePath.split('/').at(-1);
      if (files[file] instanceof Error) throw files[file];
      return files[file];
    },
    async rename(source, destination) {
      renames.push([source, destination]);
    },
  };
}

test('processes valid activity JSON and moves it after ride processing succeeds', async () => {
  const file = 'activity-7-42-data.json';
  const filesystem = createFilesystem({ [file]: JSON.stringify({ watts: { data: [100] } }) });
  const pool = { query() {} };
  const processorCalls = [];

  assert.equal(await processRideFile(file, {
    filesystem,
    inputDirectory: '/input',
    processedDirectory: '/output',
    pool,
    rideProcessor: async (...args) => processorCalls.push(args),
    logger() {},
  }), true);

  assert.deepEqual(processorCalls, [[
    { pg: pool },
    7,
    42,
    { watts: { data: [100] } },
  ]]);
  assert.deepEqual(filesystem.renames, [['/input/activity-7-42-data.json', '/output/activity-7-42-data.json']]);
});

test('skips non-JSON files, directories, malformed names, and invalid IDs', async () => {
  const filesystem = createFilesystem({
    'activity-7-42-data.json': JSON.stringify({}),
    'activity-nope-42-data.json': JSON.stringify({}),
    'bad-name.json': JSON.stringify({}),
    'directory.json': 'directory',
  });
  const logged = [];
  const processed = [];
  const options = {
    filesystem,
    inputDirectory: '/input',
    processedDirectory: '/output',
    pool: { query() {} },
    rideProcessor: async (...args) => processed.push(args),
    logger: (...args) => logged.push(args),
  };

  assert.equal(await processRideFile('notes.txt', options), false);
  assert.equal(await processRideFile('directory.json', options), false);
  assert.equal(await processRideFile('bad-name.json', options), false);
  assert.equal(await processRideFile('activity-nope-42-data.json', options), false);
  assert.equal(processed.length, 0);
  assert.equal(filesystem.renames.length, 0);
  assert.equal(logged.length, 2);
});

test('leaves the source file in place when parsing or ride processing fails', async () => {
  const invalidJson = 'activity-7-42-data.json';
  const filesystem = createFilesystem({ [invalidJson]: '{invalid' });
  const options = {
    filesystem,
    inputDirectory: '/input',
    processedDirectory: '/output',
    pool: { query() {} },
    logger() {},
  };

  await assert.rejects(processRideFile(invalidJson, options), SyntaxError);
  filesystem.renames.length = 0;
  filesystem.readFile = async () => JSON.stringify({});
  await assert.rejects(processRideFile(invalidJson, {
    ...options,
    rideProcessor: async () => { throw new Error('processing failed'); },
  }), /processing failed/);
  assert.equal(filesystem.renames.length, 0);
});

test('watches files until shutdown and logs directory read errors', async () => {
  const file = 'activity-7-42-data.json';
  const filesystem = createFilesystem({ [file]: JSON.stringify({}) });
  let stop = false;
  const processed = [];
  const logged = [];

  await watchForFiles({
    filesystem,
    inputDirectory: '/input',
    processedDirectory: '/output',
    pool: { query() {} },
    rideProcessor: async (...args) => processed.push(args),
    logger: (...args) => logged.push(args),
    shouldStop: () => stop,
    wait: async (milliseconds) => {
      assert.equal(milliseconds, 5000);
      stop = true;
    },
  });

  assert.equal(processed.length, 1);
  assert.equal(logged.at(-1)[0], 'Worker thread stopped processing files');

  stop = false;
  await watchForFiles({
    filesystem: { readdir: async () => { throw new Error('directory unavailable'); } },
    pool: { query() {} },
    logger: (...args) => logged.push(args),
    shouldStop: () => stop,
    wait: async () => { stop = true; },
  });
  assert.ok(logged.some(([message, , detail]) => message === 'Error watching files' && detail === 'directory unavailable'));
});

test('stops on the worker message and closes its database pool', async () => {
  const threadParentPort = new EventEmitter();
  const filesystem = { readdir: async () => [] };
  let createdPool;
  class FakePool {
    constructor(config) {
      this.config = config;
      this.closed = false;
      createdPool = this;
    }

    async end() {
      this.closed = true;
    }
  }

  await startWorker({
    threadParentPort,
    PoolClass: FakePool,
    dbConfig: { database: 'test' },
    filesystem,
    logger() {},
    wait: async () => {
      threadParentPort.emit('message', { type: 'unrelated' });
      threadParentPort.emit('message', { type: 'shutdown' });
    },
  });

  assert.deepEqual(createdPool.config, { database: 'test' });
  assert.equal(createdPool.closed, true);
});

test('interrupts the polling delay promptly when shutdown is requested', async () => {
  const threadParentPort = new EventEmitter();
  let poolClosed = false;
  class FakePool {
    async end() {
      poolClosed = true;
    }
  }

  const startedAt = Date.now();
  const shutdownTimer = setTimeout(() => {
    threadParentPort.emit('message', { type: 'shutdown' });
  }, 20);
  await startWorker({
    threadParentPort,
    PoolClass: FakePool,
    filesystem: { readdir: async () => [] },
    logger() {},
  });
  clearTimeout(shutdownTimer);

  assert.ok(Date.now() - startedAt < 2000, 'shutdown should not wait for the full polling interval');
  assert.equal(poolClosed, true);
});

test('rejects startup without a parent port before creating the database pool', async () => {
  let poolCreated = false;
  class FakePool {
    constructor() {
      poolCreated = true;
    }
  }

  await assert.rejects(
    startWorker({ threadParentPort: null, PoolClass: FakePool }),
    /Worker parent port is unavailable/,
  );
  assert.equal(poolCreated, false);
});
