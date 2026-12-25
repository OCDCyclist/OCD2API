const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');
const {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
} = require('@aws-sdk/client-s3');

const bucketUtilitiesPath = require.resolve('../utility/bucketUtilities');
const processRideDataPath = require.resolve('./../processing/processRideData');
const processExistingFilePath = require.resolve('../processing/processExistingFile');
const watcherPath = require.resolve('../processing/watchForBucketItems');

function installModuleMock(filePath, exports) {
  const mock = new Module(filePath, module);
  mock.filename = filePath;
  mock.loaded = true;
  mock.exports = exports;
  require.cache[filePath] = mock;
}

function restoreModules(previousModules, pathsToClear) {
  for (const filePath of pathsToClear) delete require.cache[filePath];
  for (const [filePath, cachedModule] of previousModules) {
    if (cachedModule) require.cache[filePath] = cachedModule;
    else delete require.cache[filePath];
  }
}

test('reprocesses a named activity file and rejects malformed keys', async (t) => {
  const paths = [bucketUtilitiesPath, processRideDataPath, processExistingFilePath];
  const previousModules = paths.map((filePath) => [filePath, require.cache[filePath]]);
  const calls = [];
  installModuleMock(bucketUtilitiesPath, {
    streamToString: async () => '{"watts":[100]}',
  });
  installModuleMock(processRideDataPath, {
    processRideData: async (...args) => calls.push(args),
  });
  delete require.cache[processExistingFilePath];
  const { processExistingRideFile } = require(processExistingFilePath);
  const originalLog = console.log;
  console.log = () => {};
  t.after(() => {
    console.log = originalLog;
    restoreModules(previousModules, paths);
  });

  const sent = [];
  const fastify = {
    s3Client: {
      send: async (command) => {
        sent.push(command);
        return { Body: {} };
      },
    },
  };
  const key = 'activities/input/activity-7-42-99.json';
  assert.equal(
    await processExistingRideFile(fastify, key),
    `Reprocessing complete for: ${key}`
  );
  assert.ok(sent[0] instanceof GetObjectCommand);
  assert.deepEqual(sent[0].input, { Bucket: 'ocdcyclistbucket', Key: key });
  assert.deepEqual(calls, [[fastify, 7, 42, { watts: [100] }]]);
  await assert.rejects(processExistingRideFile(fastify, 'activities/input/bad-name.json'), /Invalid file name format/);
});

test('claims JSON bucket objects, processes them, and stops on its polling delay', async (t) => {
  const paths = [bucketUtilitiesPath, processRideDataPath, watcherPath];
  const previousModules = paths.map((filePath) => [filePath, require.cache[filePath]]);
  const processed = [];
  const moved = [];
  installModuleMock(bucketUtilitiesPath, {
    streamToString: async () => '{"watts":[100]}',
    moveActivityFileToOutputBucket: async (...args) => moved.push(args),
  });
  installModuleMock(processRideDataPath, {
    processRideData: async (...args) => processed.push(args),
  });
  delete require.cache[watcherPath];
  const watcher = require(watcherPath);
  const originalSetTimeout = global.setTimeout;
  const originalLog = console.log;
  global.setTimeout = (callback, milliseconds) => {
    assert.equal(milliseconds, 10_000);
    setImmediate(() => {
      watcher.shutdown();
      callback();
    });
    return 1;
  };
  console.log = () => {};
  t.after(() => {
    global.setTimeout = originalSetTimeout;
    console.log = originalLog;
    restoreModules(previousModules, paths);
  });

  const commands = [];
  const fastify = {
    s3Client: {
      send: async (command) => {
        commands.push(command);
        if (command instanceof ListObjectsV2Command) {
          return {
            Contents: [
              { Key: 'activities/input/readme.txt' },
              { Key: 'activities/input/activity-7-42-99.json' },
            ],
          };
        }
        return { Body: {} };
      },
    },
    log: { warn: () => {} },
  };

  await watcher.watchForBucketItems(fastify);
  assert.ok(commands.some((command) => command instanceof ListObjectsV2Command));
  assert.ok(commands.some((command) => command instanceof CopyObjectCommand));
  assert.ok(commands.some((command) => command instanceof DeleteObjectCommand));
  assert.ok(commands.some((command) => command instanceof GetObjectCommand));
  assert.deepEqual(processed, [[fastify, 7, 42, { watts: [100] }]]);
  assert.deepEqual(moved, [[fastify, 7, 42, '99']]);
});

test('continues after bucket claim, item-processing, and listing failures', async (t) => {
  const paths = [bucketUtilitiesPath, processRideDataPath, watcherPath];
  const previousModules = paths.map((filePath) => [filePath, require.cache[filePath]]);
  const warnings = [];
  const errors = [];
  let listCalls = 0;
  let delayCount = 0;
  installModuleMock(bucketUtilitiesPath, {
    streamToString: async () => '{"watts":[100]}',
    moveActivityFileToOutputBucket: async () => {},
  });
  installModuleMock(processRideDataPath, { processRideData: async () => {} });
  delete require.cache[watcherPath];
  const watcher = require(watcherPath);
  const originalSetTimeout = global.setTimeout;
  const originalLog = console.log;
  const originalError = console.error;
  global.setTimeout = (callback, milliseconds) => {
    assert.equal(milliseconds, 10_000);
    setImmediate(() => {
      if (++delayCount === 4) watcher.shutdown();
      callback();
    });
    return 1;
  };
  console.log = () => {};
  console.error = (...args) => errors.push(args);
  t.after(() => {
    global.setTimeout = originalSetTimeout;
    console.log = originalLog;
    console.error = originalError;
    restoreModules(previousModules, paths);
  });

  const fastify = {
    s3Client: {
      send: async (command) => {
        if (command instanceof ListObjectsV2Command) {
          listCalls += 1;
          if (listCalls === 1) return {};
          if (listCalls === 2) {
            return { Contents: [{ Key: 'activities/input/claim-fails.json' }] };
          }
          if (listCalls === 3) {
            return { Contents: [{ Key: 'activities/input/process-fails.json' }] };
          }
          throw new Error('listing failed');
        }
        if (command instanceof CopyObjectCommand
          && command.input.Key.endsWith('claim-fails.json')) {
          throw new Error('claim failed');
        }
        if (command instanceof GetObjectCommand) {
          throw new Error('download failed');
        }
        return {};
      },
    },
    log: { warn: (message) => warnings.push(message) },
  };

  await watcher.watchForBucketItems(fastify);
  assert.ok(warnings.some((message) => message.includes('claim failed')));
  assert.ok(errors.some(([message]) => message.includes('Error processing file')));
  assert.ok(errors.some(([message]) => message.includes('Error listing bucket items')));
});
