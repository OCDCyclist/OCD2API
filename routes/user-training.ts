import type { FastifyInstance } from 'fastify';
import type { operations } from '../contracts/openapi';

const { DateTime } = require('luxon');
const tagRepositoryPath = require('node:fs').existsSync(require('node:path').join(__dirname, '..', 'db', 'dbTagQueries.ts'))
  ? '../db/dbTagQueries.ts'
  : '../db/dbTagQueries';
const { getTags, addTag, removeTag, assignTags} = require(tagRepositoryPath);
const { upsertWeight, getWeightTrackerData, getWeightPeriodData } = require('../db/repository')('weights');
const { getRiderPowerCurve } = require('../db/repository')('rides');
const { calculatePowerCurveMultiple } = require('../db/repository')('calculations');
const { enqueueWeightCumulativeRefresh } = require('../services/service')('background-work-service');
const {isRiderId, isLocationId, isAssignmentId, isValidTagArray} = require('../utility/general')
const {
  arrayContract,
  bikeProperties,
  goalProperties,
  idParams,
  objectContract,
  powerCurveProperties,
  settingProperties,
} = require('../contracts/api-schemas');

type ErrorResponse = { error: string };
type OperationBody<Name extends keyof operations> =
  operations[Name] extends { requestBody: { content: { 'application/json': infer Body } } }
    ? Body
    : never;
type OperationReply<Name extends keyof operations, Status extends keyof operations[Name]['responses']> =
  operations[Name]['responses'][Status] extends { content: { 'application/json': infer Reply } }
    ? Reply
    : never;

function riderIdNumber(value: string | number): number | null {
  const result = Number.parseInt(String(value), 10);
  return Number.isNaN(result) ? null : result;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type WeightTracker = OperationReply<'getWeightTracker', 200>;
type NonEmptyWeightTracker = Exclude<WeightTracker, Record<string, never>>;
type AvailableBike = OperationReply<'getAvailableBikes', 200>[number];
type UserZone = OperationReply<'getUserZones', 200>[number];
type UserSetting = OperationReply<'getUserSettings', 200>[number];
type UserGoal = OperationReply<'getUserGoals', 200>[number];
type SavedGoal = OperationReply<'addUpdateGoal', 200>;
type RideIdRow = { rideid: number };

async function userTrainingRoutes(fastify: FastifyInstance) {

  fastify.get<{
    Reply: OperationReply<'getUserZones', 200> | ErrorResponse;
  }>('/user/zones', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getUserZones',
        summary: 'Get rider training zones',
        tag: 'user',
        properties: {
          zonetype: { type: 'string' },
          zonevalues: { type: 'string' },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    let query = `Select zonetype, zonevalues from riderzones where riderid = $1;`
    const params = [id];

    try {
      const { rows } = await fastify.pg.query<UserZone>(query, params);

      // If no zones are found, return an empty array
      if (rows.length === 0) {
        return reply.code(200).send([]);
      }

      // Send the filtered rides
      return reply.code(200).send(rows);

    } catch (err) {
      request.log.error({ err: err }, 'Database error retrieving zones:');
      return reply.code(500).send({ error: 'Database error retrieving zones' });
    }
  });

  fastify.get<{
    Reply: OperationReply<'getUserPowerCurve', 200> | ErrorResponse;
  }>('/user/powercurve', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getUserPowerCurve',
        summary: 'Get rider power curve',
        tag: 'user',
        properties: powerCurveProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result = await getRiderPowerCurve(fastify, id);
      return reply.code(200).send(result);
    } catch (err) {
      request.log.error({ err: err }, 'Database error retrieving powercurve:');
      return reply.code(500).send({ error: 'Database error retrieving powercurve' });
    }
  });

  fastify.get<{
    Params: { year: string };
    Reply: { message: string } | ErrorResponse;
  }>('/user/powercurve/:year',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { year } = request.params;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const yearToRefresh = parseInt(year, 10);
    if (isNaN(yearToRefresh) || yearToRefresh < 2000 || yearToRefresh > 2100) {
      return reply.code(400).send({ error: 'Invalid or missing year' });
    }

    let query = `
        SELECT
            rideid
        FROM
            rides
        WHERE
            riderid = $1
            and EXTRACT(YEAR FROM date) = $2
        ORDER BY
            date;
        `;

    const params = [riderId, yearToRefresh];
    const { rows } = await fastify.pg.query<RideIdRow>(query, params);

    if(!Array.isArray(rows) || rows.length === 0){
      return reply.code(400).send({ error: `No rides exist for year: ${yearToRefresh}` });
    }

    try {
      const rideids = rows.map((ride) => ride.rideid);
      const update = await calculatePowerCurveMultiple(fastify, id, rideids, String(yearToRefresh));
      return reply.code(200).send({ message: `Powercurve for year: ${yearToRefresh} has been updated with ${update}` });
    } catch (err) {
      request.log.error({ err: err }, `Database error calculating powercurve for year: ${yearToRefresh}`);
      return reply.code(500).send({ error: `Database error calculating powercurve for year: ${yearToRefresh}` });
    }
  });
}

module.exports = userTrainingRoutes;
