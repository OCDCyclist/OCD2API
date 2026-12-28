const assert = require('node:assert/strict');
const Module = require('node:module');
const test = require('node:test');
const axios = require('axios');
const fastifyFactory = require('fastify');

const modulePaths = [
  require.resolve('../db/repositories/rides.ts'),
  require.resolve('../db/repositories/segments.ts'),
  require.resolve('../db/repositories/clusters.ts'),
  require.resolve('../db/repositories/calculations.ts'),
  require.resolve('../db/stravaAdmin'),
  require.resolve('../db/stravaRideData'),
  require.resolve('../utility/clustering'),
  require.resolve('../utility/bucketUtilities'),
  require.resolve('../processing/watchForBucketItems'),
  require.resolve('../routes/strava.ts'),
];
const [rideRepositoryPath, segmentRepositoryPath, clusterRepositoryPath,
  calculationRepositoryPath, stravaAdminPath, stravaRideDataPath, clusteringPath,
  bucketPath, watcherPath, routePath] = modulePaths;

function mockModule(path, exports) {
  const mock = new Module(path, module);
  mock.filename = path;
  mock.loaded = true;
  mock.exports = exports;
  require.cache[path] = mock;
}

function createHarness(overrides = {}) {
  const previous = new Map(modulePaths.map((path) => [path, require.cache[path]]));
  const calls = [];
  const invoke = (name, fallback) => async (...args) => {
    calls.push([name, args]);
    if (overrides.fail === name) throw new Error(`${name} failed`);
    const result = overrides[name] ?? fallback;
    return typeof result === 'function' ? result(...args) : result;
  };
  const dbMethods = [
    'getFirstSegmentEffortDate', 'upsertRides', 'updateSegmentStats',
    'updateStarredSegments', 'processRideSegments', 'processSegmentEfforts',
    'processRideStreams', 'getActiveCentroid', 'getStravaIdForRideId',
    'getRideIdForMostRecentMissingStreams', 'calculateRideBoundingBoxForRideId',
  ];
  const dbExports = Object.fromEntries(dbMethods.map((name) => [
    name,
    invoke(name, name === 'upsertRides' ? [] : name === 'getRideIdForMostRecentMissingStreams' ? [] : null),
  ]));
  mockModule(rideRepositoryPath, dbExports);
  mockModule(segmentRepositoryPath, dbExports);
  mockModule(clusterRepositoryPath, dbExports);
  mockModule(calculationRepositoryPath, dbExports);
  mockModule(stravaAdminPath, {
    getStravaCredentials: invoke('getStravaCredentials', { clientid: 'client', clientsecret: 'secret' }),
    getStravaTokens: invoke('getStravaTokens', {
      accesstoken: 'access',
      refreshtoken: 'refresh',
      accesstokenexpires: '9999999999',
    }),
    isStravaTokenExpired: () => overrides.expired ?? false,
    refreshStravaToken: invoke('refreshStravaToken', 'refreshed'),
    getStravaToken: invoke('getStravaToken', 'access'),
  });
  const rideDataMethods = [
    'getStravaRecentRides', 'getStravaStarredSegments', 'getStravaSegmentById',
    'getStravaActivityById', 'getStravaActivityStreamsById', 'getStravaAthleteDetail',
    'getStravaSegmentEffortsForRider',
  ];
  const rideDataDefaults = {
    getStravaRecentRides: [{ id: 10 }],
    getStravaStarredSegments: [{ id: 11 }],
    getStravaSegmentById: { id: 12 },
    getStravaActivityById: { id: 13 },
    getStravaActivityStreamsById: { watts: { data: [100] } },
    getStravaAthleteDetail: { id: 7 },
    getStravaSegmentEffortsForRider: [],
  };
  mockModule(stravaRideDataPath, Object.fromEntries(rideDataMethods.map((name) => [
    name,
    invoke(name, rideDataDefaults[name]),
  ])));
  mockModule(clusteringPath, { clusterRides: invoke('clusterRides', true) });
  mockModule(bucketPath, {
    writeActivityFileToBucket: invoke('writeActivityFileToBucket', 'activity.json'),
  });
  mockModule(watcherPath, { watchForBucketItems: invoke('watchForBucketItems', undefined) });

  const originalEnv = {};
  for (const [name, value] of Object.entries({
    STRAVA_CLIENT_ID: 'test-client',
    STRAVA_CLIENT_SECRET: 'test-secret',
    STRAVA_REDIRECT_URI: 'http://localhost/callback',
  })) {
    originalEnv[name] = process.env[name];
    process.env[name] = value;
  }
  delete require.cache[routePath];
  const route = require(routePath);
  const fastify = fastifyFactory({ logger: false });
  fastify.decorate('authenticate', async (request) => {
    request.user = { riderId: overrides.riderId ?? 7 };
  });
  fastify.decorate('pg', {
    query: async (...args) => {
      calls.push(['pg.query', args]);
      return overrides.queryResult ?? { rows: [{ rideid: 25 }], rowCount: 1 };
    },
  });

  return {
    route,
    fastify,
    calls,
    restore() {
      for (const path of modulePaths) {
        delete require.cache[path];
        const cachedModule = previous.get(path);
        if (cachedModule) require.cache[path] = cachedModule;
      }
      for (const [name, value] of Object.entries(originalEnv)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    },
  };
}

test('serves Strava rider reads and starts background ride and segment updates', async (t) => {
  const harness = createHarness({
    upsertRides: [{ id: 10, rideid: 25 }],
    getRideIdForMostRecentMissingStreams: [{ rideid: 25 }],
    getStravaIdForRideId: 10,
    getActiveCentroid: 5,
  });
  const originalLog = console.log;
  const originalError = console.error;
  console.log = () => {};
  console.error = () => {};
  t.after(async () => {
    console.log = originalLog;
    console.error = originalError;
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  const update = await harness.fastify.inject('/rider/updateStrava');
  assert.equal(update.statusCode, 200);
  assert.equal(JSON.parse(update.body).ridesAddedCount, 1);
  const starred = await harness.fastify.inject('/rider/updateStarredSegments');
  assert.equal(starred.statusCode, 200);
  const segment = await harness.fastify.inject('/rider/updateSegmentById/12');
  assert.deepEqual(JSON.parse(segment.body), { segmentResponse: { id: 12 } });
  const effort = await harness.fastify.inject('/rider/updateSegmentEfforts/12');
  assert.equal(effort.statusCode, 200);
  assert.equal((await harness.fastify.inject('/rider/viewRecent')).statusCode, 200);
  assert.deepEqual(JSON.parse((await harness.fastify.inject('/rider/getActivityDetail/13')).body), { id: 13 });
  assert.equal((await harness.fastify.inject('/rider/writeActivityStreams/13')).body, 'activity.json');
  const activityStreams = await harness.fastify.inject('/rider/getActivityStreams/25');
  assert.equal(activityStreams.statusCode, 200);
  assert.deepEqual(JSON.parse(activityStreams.body), {
    processed: true,
    rideid: 25,
    stravaId: 10,
  });
  assert.equal((await harness.fastify.inject('/rider/getActivityStreams/updateMissing')).statusCode, 200);
  assert.deepEqual(JSON.parse((await harness.fastify.inject('/rider/getAthleteDetail')).body), { id: 7 });

  await new Promise(setImmediate);
  assert.equal((await harness.fastify.inject('/rider/processInputFiles')).body, 'true');
  assert.ok(harness.calls.some(([name]) => name === 'processRideSegments'));
  assert.ok(harness.calls.some(([name]) => name === 'processRideStreams'));
  assert.ok(harness.calls.some(([name]) => name === 'updateStarredSegments'));
  assert.ok(harness.calls.some(([name]) => name === 'watchForBucketItems'));
});

test('validates rider and Strava IDs and returns missing-ride errors', async (t) => {
  const harness = createHarness({ queryResult: { rows: [] } });
  t.after(async () => {
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  assert.equal((await harness.fastify.inject('/rider/updateSegmentById/nope')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/rider/getActivityDetail/nope')).statusCode, 400);
  assert.equal((await harness.fastify.inject('/rider/writeActivityStreams/13')).statusCode, 400);

  const invalidRider = createHarness({ riderId: 'bad' });
  await invalidRider.fastify.register(invalidRider.route);
  assert.equal((await invalidRider.fastify.inject('/rider/getAthleteDetail')).statusCode, 400);
  invalidRider.restore();
  await invalidRider.fastify.close();
});

test('refreshes expired tokens and tolerates failed missing-stream lookups', async (t) => {
  const originalError = console.error;
  console.error = () => {};
  t.after(() => { console.error = originalError; });
  const expired = createHarness({ expired: true });
  await expired.fastify.register(expired.route);
  const recent = await expired.fastify.inject('/rider/viewRecent');
  assert.equal(recent.statusCode, 200);
  assert.ok(expired.calls.some(([name]) => name === 'refreshStravaToken'));
  assert.ok(expired.calls.some(([name, args]) => name === 'getStravaRecentRides' && args[0] === 'refreshed'));
  expired.restore();
  await expired.fastify.close();

  const failedLookup = createHarness({ fail: 'getRideIdForMostRecentMissingStreams' });
  await failedLookup.fastify.register(failedLookup.route);
  const failed = await failedLookup.fastify.inject('/rider/getActivityStreams/updateMissing');
  assert.equal(failed.statusCode, 200);
  assert.deepEqual(JSON.parse(failed.body), { processed: false });
  failedLookup.restore();
  await failedLookup.fastify.close();

  const failedRide = createHarness({
    getRideIdForMostRecentMissingStreams: [{ rideid: 25 }],
    fail: 'getStravaIdForRideId',
  });
  await failedRide.fastify.register(failedRide.route);
  const processed = await failedRide.fastify.inject('/rider/getActivityStreams/updateMissing');
  assert.equal(processed.statusCode, 200);
  assert.deepEqual(JSON.parse(processed.body), { processed: true });
  failedRide.restore();
  await failedRide.fastify.close();
});

test('refreshes expired tokens across authenticated Strava routes', async (t) => {
  const harness = createHarness({ expired: true });
  const originalLog = console.log;
  console.log = () => {};
  t.after(async () => {
    console.log = originalLog;
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  const endpoints = [
    '/rider/updateStrava',
    '/rider/updateStarredSegments',
    '/rider/updateSegmentById/12',
    '/rider/updateSegmentEfforts/12',
    '/rider/viewRecent',
    '/rider/getActivityDetail/13',
    '/rider/writeActivityStreams/13',
    '/rider/processInputFiles',
    '/rider/getActivityStreams/25',
    '/rider/getActivityStreams/updateMissing',
    '/rider/getAthleteDetail',
  ];
  for (const url of endpoints) {
    assert.equal((await harness.fastify.inject(url)).statusCode, 200, url);
  }

  await new Promise(setImmediate);
  assert.equal(
    harness.calls.filter(([name]) => name === 'refreshStravaToken').length,
    endpoints.length - 1,
  );
});

test('handles Strava OAuth redirects, callbacks, and token refreshes', async (t) => {
  const harness = createHarness();
  const originalPost = axios.post;
  const originalError = harness.fastify.log.error;
  axios.post = async () => ({
    data: { access_token: 'new-access', refresh_token: 'new-refresh', expires_at: 1234 },
  });
  t.after(async () => {
    axios.post = originalPost;
    harness.fastify.log.error = originalError;
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  const redirect = await harness.fastify.inject('/strava/auth/strava');
  assert.equal(redirect.statusCode, 302);
  assert.match(redirect.headers.location, /client_id=test-client/);
  assert.equal((await harness.fastify.inject('/strava/callback')).statusCode, 400);
  assert.deepEqual(JSON.parse((await harness.fastify.inject('/strava/callback?code=code')).body), {
    accessToken: 'new-access',
    refreshToken: 'new-refresh',
    expiresAt: 1234,
  });
  assert.equal((await harness.fastify.inject('/strava/refresh-token')).statusCode, 400);
  assert.deepEqual(JSON.parse((await harness.fastify.inject('/strava/refresh-token?refreshToken=refresh')).body), {
    accessToken: 'new-access',
    refreshToken: 'new-refresh',
    expiresAt: 1234,
  });
});

test('returns error responses when Strava OAuth requests fail', async (t) => {
  const harness = createHarness();
  const originalPost = axios.post;
  axios.post = async () => { throw new Error('offline'); };
  t.after(async () => {
    axios.post = originalPost;
    harness.restore();
    await harness.fastify.close();
  });
  await harness.fastify.register(harness.route);

  assert.equal((await harness.fastify.inject('/strava/callback?code=code')).statusCode, 500);
  assert.equal((await harness.fastify.inject('/strava/refresh-token?refreshToken=refresh')).statusCode, 500);
});
