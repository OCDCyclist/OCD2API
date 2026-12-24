const assert = require('node:assert/strict');
const test = require('node:test');
const axios = require('axios');
const {
  getStravaCredentials,
  getStravaTokens,
  isStravaTokenExpired,
  refreshStravaToken,
} = require('../db/stravaAdmin');

const createFastify = (query) => ({ pg: { query } });

test('loads Strava credentials and rider tokens', async () => {
  const responses = [
    { rows: [{ clientid: 'client', clientsecret: 'secret' }] },
    { rows: [{ accesstoken: 'access', refreshtoken: 'refresh' }] },
    { rows: [] },
    { rows: [] },
  ];
  const fastify = createFastify(async () => responses.shift());

  assert.deepEqual(await getStravaCredentials(fastify), {
    clientid: 'client',
    clientsecret: 'secret',
  });
  assert.deepEqual(await getStravaTokens(fastify, 7), {
    accesstoken: 'access',
    refreshtoken: 'refresh',
  });
  await assert.rejects(getStravaCredentials(fastify), /No stravapi credentials/);
  await assert.rejects(getStravaTokens(fastify, 7), /No strava tokens/);
  assert.equal(await getStravaTokens(fastify, '7'), null);
  assert.equal(await getStravaCredentials({}), undefined);
  assert.equal(await getStravaTokens({}, 7), null);
});

test('wraps Strava credential and token query errors', async () => {
  const fastify = createFastify(async () => { throw new Error('offline'); });

  await assert.rejects(getStravaCredentials(fastify), /Database error fetching getStravaCredentials.*offline/);
  await assert.rejects(getStravaTokens(fastify, 7), /Database error fetching getStravaTokens.*offline/);
});

test('detects missing and expired tokens', () => {
  assert.equal(isStravaTokenExpired(null), true);
  assert.equal(isStravaTokenExpired({}), true);
  assert.equal(isStravaTokenExpired({ accesstokenexpires: '1' }), true);
  assert.equal(isStravaTokenExpired({
    accesstokenexpires: String(Math.floor(Date.now() / 1000) + 3600),
  }), false);
});

test('refreshes an access token and persists the token response', async (t) => {
  const originalPost = axios.post;
  t.after(() => { axios.post = originalPost; });
  const posted = [];
  axios.post = async (...args) => {
    posted.push(args);
    return {
      data: {
        access_token: 'new-access',
        refresh_token: 'new-refresh',
        expires_at: 1234,
      },
    };
  };
  let queryArgs;
  const fastify = createFastify(async (...args) => {
    queryArgs = args;
    return { rowCount: 1, rows: [] };
  });

  assert.equal(
    await refreshStravaToken(fastify, 7, 'old-refresh', 'client', 'secret'),
    'new-access',
  );
  assert.equal(posted[0][0], 'https://www.strava.com/oauth/token');
  assert.deepEqual(queryArgs[1], ['new-access', 'new-refresh', 1234, 7]);
});
