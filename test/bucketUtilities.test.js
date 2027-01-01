const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const test = require('node:test');
const {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
} = require('@aws-sdk/client-s3');
const {
  moveActivityFileToOutputBucket,
  readActivityFileFromBucket,
  streamToString,
  writeActivityFileToBucket,
} = require('../utility/bucketUtilities');

const validFastify = (send, log = {}) => ({
  pg: { query() {} },
  s3Client: { send },
  log,
});

test('uploads activity JSON after validating Fastify and identifiers', async () => {
  const commands = [];
  const fastify = validFastify(async (command) => commands.push(command));

  assert.equal(
    await writeActivityFileToBucket(fastify, 7, 42, 99, { watts: [1, 2] }),
    'https://ocdcyclistbucket.sfo2.digitaloceanspaces.com/activities/input/activity-7-42-99.json'
  );
  assert.ok(commands[0] instanceof PutObjectCommand);
  assert.deepEqual(commands[0].input, {
    Bucket: 'ocdcyclistbucket',
    Key: 'activities/input/activity-7-42-99.json',
    Body: JSON.stringify({ watts: [1, 2] }, null, 2),
    ContentType: 'application/json',
  });
  await assert.rejects(writeActivityFileToBucket({}, 7, 42, 99, {}), /fastify/);
  await assert.rejects(writeActivityFileToBucket(fastify, '7', 42, 99, {}), /riderId/);
  await assert.rejects(writeActivityFileToBucket(fastify, 7, '42', 99, {}), /rideid/);

  const failingClient = validFastify(async () => { throw new Error('spaces unavailable'); });
  await assert.rejects(
    writeActivityFileToBucket(failingClient, 7, 42, 99, {}),
    /Failed to upload file to bucket: spaces unavailable/
  );
});

test('reads and parses activity JSON from a streamed body', async () => {
  const commands = [];
  const fastify = validFastify(async (command) => {
    commands.push(command);
    return { Body: Readable.from([Buffer.from('{"rideid":42}')]) };
  });

  assert.deepEqual(await readActivityFileFromBucket(fastify, 7, 42, 99), { rideid: 42 });
  assert.ok(commands[0] instanceof GetObjectCommand);
  assert.deepEqual(commands[0].input, {
    Bucket: 'ocdcyclistbucket',
    Key: 'activities/input/activity-7-42-99.json',
  });
  await assert.rejects(readActivityFileFromBucket({}, 7, 42, 99), /fastify/);
  await assert.rejects(readActivityFileFromBucket(fastify, 7, '42', 99), /rideid/);
  await assert.rejects(
    readActivityFileFromBucket(validFastify(async () => ({
      Body: Readable.from([Buffer.from('not json')]),
    })), 7, 42, 99),
    /Failed to read file from bucket/
  );
});

test('moves files to the output location and logs failed moves', async () => {
  const commands = [];
  const fastify = validFastify(async (command) => commands.push(command));

  assert.equal(await moveActivityFileToOutputBucket(fastify, 7, 42, 99), true);
  assert.ok(commands[0] instanceof CopyObjectCommand);
  assert.equal(commands[0].input.CopySource, 'ocdcyclistbucket/activities/processing/activity-7-42-99.json');
  assert.ok(commands[1] instanceof DeleteObjectCommand);
  assert.equal(commands[1].input.Key, 'activities/processing/activity-7-42-99.json');
  await assert.rejects(moveActivityFileToOutputBucket({}, 7, 42, 99), /fastify/);

  const errors = [];
  const failed = validFastify(async () => { throw new Error('copy failed'); }, {
    error: (fields, message) => errors.push({ fields, message }),
  });
  assert.equal(await moveActivityFileToOutputBucket(failed, 7, 42, 99), false);
  assert.match(errors[0].fields.err.message, /copy failed/);
  assert.equal(errors[0].message, 'Failed to move file to output bucket');
});

test('converts readable streams to strings and rejects stream errors', async () => {
  assert.equal(
    await streamToString(Readable.from([Buffer.from('first'), Buffer.from(' second')])),
    'first second'
  );

  const brokenStream = new Readable({
    read() {
      this.destroy(new Error('stream failed'));
    },
  });
  await assert.rejects(streamToString(brokenStream), /stream failed/);
});
