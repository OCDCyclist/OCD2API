const assert = require('node:assert/strict');
const test = require('node:test');
const axios = require('axios');
const {
  convertGearIdToOCD,
  getStravaRecentRides,
  getStravaStarredSegments,
  getStravaSegmentById,
  getStravaSegmenEffortsById,
  getStravaActivityById,
  getStravaActivityStreamsById,
  getStravaAthleteDetail,
  getStravaSegmentEffortsForRider,
} = require('../db/stravaRideData');

test('maps Strava gear IDs to bikes and falls back when no match exists', async () => {
  const calls = [];
  const fastify = {
    pg: {
      query: async (...args) => {
        calls.push(args);
        return { rows: [{ bikeid: 12 }] };
      },
    },
  };
  assert.equal(await convertGearIdToOCD(fastify, 7, 'gear', 3), 12);
  assert.equal(await convertGearIdToOCD({ pg: { query: async () => ({ rows: [] }) } }, 7, 'gear', 3), 3);
  assert.equal(await convertGearIdToOCD(fastify, '7', 'gear', 3), null);
  assert.deepEqual(calls[0][1], [7, 'gear']);
});

test('requests Strava resources with the expected endpoints and parameters', async (t) => {
  const originalGet = axios.get;
  const calls = [];
  t.after(() => { axios.get = originalGet; });
  axios.get = async (...args) => {
    calls.push(args);
    return { status: 200, data: [{ id: 1 }] };
  };

  assert.deepEqual(await getStravaRecentRides('token', 10), [{ id: 1 }]);
  assert.deepEqual(await getStravaStarredSegments('token', 20), [{ id: 1 }]);
  assert.deepEqual(await getStravaSegmentById('token', 5), [{ id: 1 }]);
  assert.deepEqual(await getStravaSegmenEffortsById('token', 5, 'start', 'end'), {
    status: 200,
    data: [{ id: 1 }],
  });
  assert.deepEqual(await getStravaActivityById('token', 8), [{ id: 1 }]);
  assert.deepEqual(await getStravaActivityStreamsById('token', 8), [{ id: 1 }]);
  assert.deepEqual(await getStravaAthleteDetail('token'), [{ id: 1 }]);

  assert.equal(calls[0][0], 'https://www.strava.com/api/v3/athlete/activities');
  assert.equal(calls[0][1].params.per_page, 10);
  assert.equal(calls[2][0], 'https://www.strava.com/api/v3/segments/5');
  assert.equal(calls[3][1].params.segment_id, 5);
  assert.equal(calls[4][0], 'https://www.strava.com/api/v3/activities/8?include_all_efforts=true');
  assert.match(calls[5][1].params.keys, /heartrate,cadence,watts/);
});

test('returns no stream data when Strava rejects the stream request', async (t) => {
  const originalGet = axios.get;
  const originalLog = console.log;
  t.after(() => {
    axios.get = originalGet;
    console.log = originalLog;
  });
  axios.get = async () => { throw new Error('offline'); };
  console.log = () => {};

  assert.equal(await getStravaActivityStreamsById('token', 8), undefined);
});

test('collects efforts across date windows and stops when a request fails', async (t) => {
  const originalGet = axios.get;
  const originalLog = console.log;
  const originalError = console.error;
  const requests = [];
  t.after(() => {
    axios.get = originalGet;
    console.log = originalLog;
    console.error = originalError;
  });
  console.log = () => {};
  console.error = () => {};
  axios.get = async (url, options) => {
    requests.push([url, options]);
    return { status: 200, data: [{ id: requests.length }] };
  };

  assert.deepEqual(
    await getStravaSegmentEffortsForRider('token', 5, 7, '2007-01-01'),
    [{ id: 1 }],
  );
  assert.equal(requests.length, 1);
  assert.equal(requests[0][0], 'https://www.strava.com/api/v3/segment_efforts');
  assert.equal(requests[0][1].params.segment_id, 5);

  axios.get = async () => { throw new Error('offline'); };
  assert.deepEqual(
    await getStravaSegmentEffortsForRider('token', 5, 7, '2007-01-01'),
    [],
  );
});
