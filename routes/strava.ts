import type { FastifyInstance } from 'fastify';

const axios = require('axios');

const { upsertRides,
        processRideStreams,
        getStravaIdForRideId,
        getRideIdForMostRecentMissingStreams,
} = require('../db/repository')('rides');
const { getActiveCentroid } = require('../db/repository')('clusters');
const { calculateRideBoundingBoxForRideId } = require('../db/repository')('calculations');
const {
        getFirstSegmentEffortDate,
        updateSegmentStats,
        updateStarredSegments,
        processRideSegments,
        processSegmentEfforts,
} = require('../db/repository')('segments');
const { getStravaCredentials,
        getStravaTokens,
        isStravaTokenExpired,
        refreshStravaToken,
        getStravaToken,
} = require('../db/stravaAdmin');
const { getStravaRecentRides,
        getStravaStarredSegments,
        getStravaSegmentById,
        getStravaActivityById,
        getStravaActivityStreamsById,
        getStravaAthleteDetail,
        getStravaSegmentEffortsForRider,
} = require('../db/stravaRideData');
const { clusterRides } = require('../utility/clustering');
const {
  enqueueSegmentEfforts,
  enqueueSegmentStatsUpdate,
  enqueueStarredSegmentSync,
  enqueueStravaRideBatch,
} = require('../services/service')('background-work-service');
const { writeActivityFileToBucket } = require('../utility/bucketUtilities');
const { watchForBucketItems } = require("../processing/watchForBucketItems");
const { logDetailMessage } = require("../utility/general");

const STRAVA_CLIENT_ID = process.env.STRAVA_CLIENT_ID;
const STRAVA_CLIENT_SECRET = process.env.STRAVA_CLIENT_SECRET;
const STRAVA_REDIRECT_URI = process.env.STRAVA_REDIRECT_URI;

const defaultBikeId = 2581;

type ErrorResponse = { error: string };
type StravaTokens = {
  accesstoken: string;
  refreshtoken: string;
  accesstokenexpires: string | number;
};
type StravaCredentials = { clientid: string; clientsecret: string };
type AddedRide = { id: number; rideid: number };
type RideIdRow = { rideid: number };
type OAuthTokenResponse = {
  data: {
    access_token: string;
    refresh_token: string;
    expires_at: number;
  };
};

function riderIdNumber(value: string | number): number | null {
  const result = Number.parseInt(String(value), 10);
  return Number.isNaN(result) ? null : result;
}

function routeId(value: string): number | null {
  const result = Number.parseInt(value, 10);
  return Number.isNaN(result) ? null : result;
}

async function refreshedTokens(fastify: FastifyInstance, riderId: string | number) {
  const credentials: StravaCredentials = await getStravaCredentials(fastify);
  const tokens: StravaTokens = await getStravaTokens(fastify, riderId);
  if (isStravaTokenExpired(tokens)) {
    tokens.accesstoken = await refreshStravaToken(
      fastify,
      riderId,
      tokens.refreshtoken,
      credentials.clientid,
      credentials.clientsecret,
    );
  }
  return tokens;
}

async function stravaRoutes(fastify: FastifyInstance) {
    fastify.get('/rider/updateStrava', { preValidation: [fastify.authenticate] }, async (request, reply) => {
        const { riderId } = request.user;  // request.user is populated after JWT verification

        const tokens = await refreshedTokens(fastify, riderId);

        const recentRides = await getStravaRecentRides(tokens.accesstoken);
        logDetailMessage('Retrieve recent rides', 'rider', riderId);

        const ridesAdded: AddedRide[] = await upsertRides(fastify, riderId, recentRides, defaultBikeId);
        logDetailMessage('Rides added', 'rider', riderId);

        await enqueueStravaRideBatch(fastify, riderId, ridesAdded);
        reply.send({
            success: true,
            ridesChecked: Array.isArray(recentRides) ? recentRides.length : 0,
            ridesAddedCount: ridesAdded.length,
            ridesAdded: ridesAdded
        });

    });

    fastify.get('/rider/updateStarredSegments', { preValidation: [fastify.authenticate] }, async (request, reply) => {
        const { riderId } = request.user;

        const tokens = await refreshedTokens(fastify, riderId);

        const starredSegmentsResponse = await getStravaStarredSegments(tokens.accesstoken);

        await enqueueStarredSegmentSync(fastify, riderId);
        reply.send({ starredSegmentsResponse });
    });

    fastify.get<{ Params: { segmentId: string }; Reply: unknown | ErrorResponse }>('/rider/updateSegmentById/:segmentId', { preValidation: [fastify.authenticate] }, async (request, reply) => {
        const { riderId } = request.user;
        const { segmentId } = request.params;

        const id = riderIdNumber(riderId);
        if (id === null) {
          return reply.code(400).send({ error: 'Invalid or missing riderId' });
        }

        const testId = routeId(segmentId);
        if (testId === null) {
          return reply.code(400).send({ error: 'Invalid or missing segmentId' });
        }

        const tokens = await refreshedTokens(fastify, riderId);

        const segmentResponse = await getStravaSegmentById(tokens.accesstoken, segmentId);

        await enqueueSegmentStatsUpdate(fastify, riderId, testId);
        reply.send({ segmentResponse });
    });

    fastify.get<{ Params: { segmentId: string }; Reply: { message: string } | ErrorResponse }>('/rider/updateSegmentEfforts/:segmentId', { preValidation: [fastify.authenticate] }, async (request, reply) => {
        const { riderId } = request.user;
        const { segmentId } = request.params;

        const id = riderIdNumber(riderId);
        if (id === null) {
          return reply.code(400).send({ error: 'Invalid or missing riderId' });
        }

        const testId = routeId(segmentId);
        if (testId === null) {
          return reply.code(400).send({ error: 'Invalid or missing segmentId' });
        }

        const tokens = await refreshedTokens(fastify, riderId);

        await enqueueSegmentEfforts(fastify, riderId, testId);
        reply.send({ message: `Segment effort update started for ${segmentId}` });
    });

    fastify.get('/rider/viewRecent', { preValidation: [fastify.authenticate] }, async (request, reply) => {
        const { riderId } = request.user;

        const tokens = await refreshedTokens(fastify, riderId);

        const recentRides = await getStravaRecentRides(tokens.accesstoken);

        reply.send(recentRides);
    });

    fastify.get<{ Params: { stravaid: string }; Reply: unknown | ErrorResponse }>('/rider/getActivityDetail/:stravaid', { preValidation: [fastify.authenticate] }, async (request, reply) => {
        const { riderId } = request.user;  // request.user is populated after JWT verification
        const { stravaid } = request.params;

        const id = riderIdNumber(riderId);
        if (id === null) {
          return reply.code(400).send({ error: 'Invalid or missing riderId' });
        }

        const stravaidNumber = routeId(stravaid);
        if (stravaidNumber === null) {
          return reply.code(400).send({ error: 'Invalid or missing stravaid' });
        }

        const tokens = await refreshedTokens(fastify, riderId);

        // Retrieve recent rides from Strava
        const stravaRideDetail = await getStravaActivityById(tokens.accesstoken, stravaid);

        reply.send(stravaRideDetail);
    });

     fastify.get<{ Params: { stravaid: string }; Reply: string | ErrorResponse }>('/rider/writeActivityStreams/:stravaid', { preValidation: [fastify.authenticate] }, async (request, reply) => {
        const { riderId } = request.user;  // request.user is populated after JWT verification
        const { stravaid } = request.params;

        const id = riderIdNumber(riderId);
        if (id === null) {
          return reply.code(400).send({ error: 'Invalid or missing riderId' });
        }

        const stravaidNumber = routeId(stravaid);
        if (stravaidNumber === null) {
          return reply.code(400).send({ error: 'Invalid or missing stravaid' });
        }

        const tokens = await refreshedTokens(fastify, riderId);

        let rideid = -1;
        const result = await fastify.pg.query<RideIdRow>('SELECT rideid FROM rides WHERE riderid = $1 AND stravaid = $2', [riderId, stravaid]);
        if(result && result.rows && result.rows.length > 0){
            rideid = result.rows[0].rideid;
        }
        if( rideid < 0){
          return reply.code(400).send({ error: 'Invalid or missing rideid for this stravaid' });
        }

        const stravaRideDetail = await getStravaActivityStreamsById(tokens.accesstoken, stravaid);
        const filename = await writeActivityFileToBucket(fastify, riderId, rideid, stravaid, stravaRideDetail);
        reply.send(filename);
    });

     fastify.get('/rider/processInputFiles', { preValidation: [fastify.authenticate] }, async (request, reply) => {
        const { riderId } = request.user;  // request.user is populated after JWT verification

        const id = riderIdNumber(riderId);
        if (id === null) {
          return reply.code(400).send({ error: 'Invalid or missing riderId' });
        }

        watchForBucketItems(fastify);

        reply.send(true);
    });

    fastify.get<{ Params: { rideid: string }; Reply: { processed: boolean; rideid: number; stravaId?: number } | ErrorResponse }>('/rider/getActivityStreams/:rideid', { preValidation: [fastify.authenticate] }, async (request, reply) => {
        const { riderId } = request.user;  // request.user is populated after JWT verification
        const { rideid } = request.params;

        const id = riderIdNumber(riderId);
        if (id === null) {
          return reply.code(400).send({ error: 'Invalid or missing riderId' });
        }

        const rideIdValue = routeId(rideid);
        if (rideIdValue === null) {
          return reply.code(400).send({ error: 'Invalid or missing rideid' });
        }

        const tokens = await refreshedTokens(fastify, riderId);

        let stravaidNumber: number | undefined;
        try{
            stravaidNumber = await getStravaIdForRideId(fastify, riderId, rideIdValue);
            const stravaRideDetail = await getStravaActivityStreamsById(tokens.accesstoken, stravaidNumber);
            await processRideStreams(fastify, riderId, rideIdValue, stravaidNumber, stravaRideDetail);
        }
        catch (databaseError) {
            request.log.error({ err: databaseError }, 'Error updating segment efforts');
        }

        reply.send({processed: true, rideid: rideIdValue, stravaId: stravaidNumber});
    });

    fastify.get('/rider/getActivityStreams/updateMissing', { preValidation: [fastify.authenticate] }, async (request, reply) => {
        const { riderId } = request.user;  // request.user is populated after JWT verification

        const id = riderIdNumber(riderId);
        if (id === null) {
          return reply.code(400).send({ error: 'Invalid or missing riderId' });
        }

        const tokens = await refreshedTokens(fastify, riderId);

        const proceessed = [];
        let rides: RideIdRow[] = [];
        try{
           rides = await getRideIdForMostRecentMissingStreams(fastify, id);
        }
        catch(error){
            request.log.error({ err: error }, 'Unable to update streams');
            return reply.send({processed: false});
        }

        for(let i = 0; i < rides.length; i++){
            const ride = rides[i];
            try{
                const stravaidNumber = await getStravaIdForRideId(fastify, id, ride.rideid);
                const stravaRideDetail = await getStravaActivityStreamsById(tokens.accesstoken, stravaidNumber);
                await processRideStreams(fastify, id, ride.rideid, stravaidNumber, stravaRideDetail);
                proceessed.push(ride.rideid);
            }
            catch(error){
                request.log.error({ err: error }, `Error updating streams for ride ${ride.rideid}`);
            }
        }

        reply.send({processed: true});
    });

    fastify.get('/rider/getAthleteDetail', { preValidation: [fastify.authenticate] }, async (request, reply) => {
        const { riderId } = request.user;  // request.user is populated after JWT verification

        const id = riderIdNumber(riderId);
        if (id === null) {
          return reply.code(400).send({ error: 'Invalid or missing riderId' });
        }

        const tokens = await refreshedTokens(fastify, riderId);

        // Retrieve recent rides from Strava
        const stravaRideDetail = await getStravaAthleteDetail(tokens.accesstoken);

        reply.send(stravaRideDetail);
    });

    // Route to redirect user to Strava's OAuth page
    fastify.get('/strava/auth/strava', (request, reply) => {
        const authorizationUrl = `https://www.strava.com/oauth/authorize?client_id=${STRAVA_CLIENT_ID}&response_type=code&redirect_uri=${STRAVA_REDIRECT_URI}&scope=read,activity:read_all&approval_prompt=auto`;

        reply.redirect(authorizationUrl);
    });

    // Route to handle callback after user authorizes
    fastify.get('/strava/callback', async (request, reply) => {
        const { code } = request.query as { code?: string };

        if (!code) {
            return reply.code(400).send({ error: 'Authorization code is missing.' });
        }

        try {
            // Exchange authorization code for access token
            const tokenResponse: OAuthTokenResponse = await axios.post('https://www.strava.com/oauth/token', {
                client_id: STRAVA_CLIENT_ID,
                client_secret: STRAVA_CLIENT_SECRET,
                code: code,
                grant_type: 'authorization_code'
            });

            const { access_token, refresh_token, expires_at } = tokenResponse.data;

            reply.send({
                accessToken: access_token,
                refreshToken: refresh_token,
                expiresAt: expires_at
            });
        } catch (error) {
            fastify.log.error('Failed to retrieve access token.');
            fastify.log.error(error);
            reply.code(500).send({ error: 'Failed to retrieve access token.' });
        }
    });

    // Route to refresh access token
    fastify.get('/strava/refresh-token', async (request, reply) => {
        const { refreshToken } = request.query as { refreshToken?: string };

        if (!refreshToken) {
            return reply.code(400).send({ error: 'Refresh token is missing.' });
        }

        try {
            // Refresh the access token
            const refreshResponse: OAuthTokenResponse = await axios.post('https://www.strava.com/oauth/token', {
                client_id: STRAVA_CLIENT_ID,
                client_secret: STRAVA_CLIENT_SECRET,
                grant_type: 'refresh_token',
                refresh_token: refreshToken
            });

            const { access_token, refresh_token, expires_at } = refreshResponse.data;

            reply.send({
                accessToken: access_token,
                refreshToken: refresh_token,
                expiresAt: expires_at
            });
        } catch (error) {
            fastify.log.error('Failed to refresh access token.');
            fastify.log.error(error);
            reply.code(500).send({ error: 'Failed to refresh access token.' });
        }
    });
}

module.exports = stravaRoutes;
