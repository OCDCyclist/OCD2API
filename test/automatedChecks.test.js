const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');

const stravaAdminPath = require.resolve('../db/stravaAdmin');
const rideRepositoryPath = require.resolve('../db/repositories/rides.ts');
const calculationsRepositoryPath = require.resolve('../db/repositories/calculations.ts');
const stravaRideDataPath = require.resolve('../db/stravaRideData');
const checksPath = require.resolve('../processing/automatedChecks');

function loadAutomatedChecks(overrides = {}) {
  const paths = [stravaAdminPath, rideRepositoryPath, calculationsRepositoryPath, stravaRideDataPath, checksPath];
  const previousModules = paths.map((filePath) => [filePath, require.cache[filePath]]);
  const calls = [];
  const names = [
    'getStravaCredentials',
    'getStravaTokens',
    'isStravaTokenExpired',
    'refreshStravaToken',
    'processRideStreams',
    'getStravaIdForRideId',
    'getRideIdForMostRecentMissingStreams',
    'getRideIdForMostRecentRides',
    'calculatePowerCurveMultiple',
    'getStravaActivityStreamsById',
  ];
  const functions = Object.fromEntries(names.map((name) => [
    name,
    (...args) => {
      calls.push([name, ...args]);
      if (overrides[name]) return overrides[name](...args);
      return name === 'isStravaTokenExpired' ? false : Promise.resolve(undefined);
    },
  ]));
  const install = (filePath, exports) => {
    const mocked = new Module(filePath, module);
    mocked.filename = filePath;
    mocked.loaded = true;
    mocked.exports = exports;
    require.cache[filePath] = mocked;
  };

  install(stravaAdminPath, {
    getStravaCredentials: functions.getStravaCredentials,
    getStravaTokens: functions.getStravaTokens,
    isStravaTokenExpired: functions.isStravaTokenExpired,
    refreshStravaToken: functions.refreshStravaToken,
  });
  install(rideRepositoryPath, {
    processRideStreams: functions.processRideStreams,
    getStravaIdForRideId: functions.getStravaIdForRideId,
    getRideIdForMostRecentMissingStreams: functions.getRideIdForMostRecentMissingStreams,
    getRideIdForMostRecentRides: functions.getRideIdForMostRecentRides,
  });
  install(calculationsRepositoryPath, {
    calculatePowerCurveMultiple: functions.calculatePowerCurveMultiple,
  });
  install(stravaRideDataPath, {
    getStravaActivityStreamsById: functions.getStravaActivityStreamsById,
  });
  delete require.cache[checksPath];

  return {
    calls,
    ...require(checksPath),
    restore() {
      for (const filePath of paths) delete require.cache[filePath];
      for (const [filePath, cachedModule] of previousModules) {
        if (cachedModule) require.cache[filePath] = cachedModule;
      }
    },
  };
}

test('refreshes expired Strava tokens and processes rides with missing streams', async (t) => {
  const harness = loadAutomatedChecks({
    getStravaCredentials: async () => ({ clientid: 'client', clientsecret: 'secret' }),
    getStravaTokens: async () => ({ accesstoken: 'old', refreshtoken: 'refresh' }),
    isStravaTokenExpired: () => true,
    refreshStravaToken: async () => 'new',
    getRideIdForMostRecentMissingStreams: async () => [{ rideid: 10 }, { rideid: 11 }],
    getStravaIdForRideId: async (_fastify, _riderId, rideId) => `strava-${rideId}`,
    getStravaActivityStreamsById: async (token, stravaId) => ({ token, stravaId }),
    processRideStreams: async () => undefined,
  });
  const originalError = console.error;
  console.error = () => {};
  t.after(() => {
    console.error = originalError;
    harness.restore();
  });

  await harness.updateMissingStreams({}, 7);
  assert.equal(harness.calls.filter(([name]) => name === 'refreshStravaToken').length, 1);
  assert.equal(harness.calls.filter(([name]) => name === 'processRideStreams').length, 2);
  const streamRead = harness.calls.find(([name]) => name === 'getStravaActivityStreamsById');
  assert.deepEqual(streamRead.slice(1), ['new', 'strava-10']);
  assert.equal(streamRead[1], 'new');
  const tokenRead = harness.calls.find(([name]) => name === 'getStravaTokens');
  assert.equal(tokenRead[2], 7);
});

test('continues after an individual stream failure and groups power curves by year', async (t) => {
  const errors = [];
  let rideLookupCount = 0;
  let curveCount = 0;
  const harness = loadAutomatedChecks({
    getStravaCredentials: async () => ({ clientid: 'client', clientsecret: 'secret' }),
    getStravaTokens: async () => ({ accesstoken: 'token', refreshtoken: 'refresh' }),
    isStravaTokenExpired: () => false,
    getRideIdForMostRecentMissingStreams: async () => [{ rideid: 1 }, { rideid: 2 }],
    getStravaIdForRideId: async (_fastify, _riderId, rideId) => {
      rideLookupCount++;
      if (rideId === 1) throw new Error('missing Strava ID');
      return `strava-${rideId}`;
    },
    getStravaActivityStreamsById: async () => ({ watts: [] }),
    processRideStreams: async () => undefined,
    getRideIdForMostRecentRides: async () => [
      { year: 2025, rideid: 1 },
      { year: 2025, rideid: 2 },
      { year: 2026, rideid: 3 },
    ],
    calculatePowerCurveMultiple: async (_fastify, _riderId, rideIds) => {
      curveCount++;
      if (rideIds.includes(3)) throw new Error('curve failed');
    },
  });
  t.after(() => {
    harness.restore();
  });
  const fastify = { log: { error: (fields, message) => errors.push({ fields, message }) } };

  await assert.rejects(harness.updateMissingStreams(fastify, 7), /missing Strava ID/);
  assert.equal(rideLookupCount, 2);
  assert.equal(errors[0].message, 'Error updating ride streams');
  assert.match(errors[0].fields.err.message, /missing Strava ID/);
  assert.equal(errors[0].fields.rideId, 1);

  await assert.rejects(harness.updatePowerCurve(fastify, 7), /curve failed/);
  assert.equal(curveCount, 2);
  assert.equal(errors[1].message, 'Error updating power curve');
  assert.match(errors[1].fields.err.message, /curve failed/);
  assert.equal(errors[1].fields.year, 2026);
});

test('logs database errors while leaving worker cycles recoverable', async (t) => {
  const errors = [];
  const harness = loadAutomatedChecks({
    getStravaCredentials: async () => ({}),
    getStravaTokens: async () => ({}),
    getRideIdForMostRecentMissingStreams: async () => { throw new Error('query failed'); },
    getRideIdForMostRecentRides: async () => { throw new Error('query failed'); },
  });
  t.after(() => {
    harness.restore();
  });
  const fastify = { log: { error: (fields, message) => errors.push({ fields, message }) } };

  await assert.rejects(harness.updateMissingStreams(fastify, 7), /query failed/);
  await assert.rejects(harness.updatePowerCurve(fastify, 7), /query failed/);
  assert.equal(errors.length, 2);
  assert.match(errors[0].fields.err.message, /query failed/);
  assert.match(errors[1].fields.err.message, /query failed/);
});

test('rejects invalid configured rider IDs before accessing Strava', async (t) => {
  const harness = loadAutomatedChecks();
  t.after(() => harness.restore());

  await assert.rejects(harness.updateMissingStreams({}, 0), /riderId must be a positive integer/);
  await assert.rejects(harness.updatePowerCurve({}, '1'), /riderId must be a positive integer/);
  assert.equal(harness.calls.length, 0);
});
