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

async function userWeightRoutes(fastify: FastifyInstance) {

  fastify.post<{
    Body: OperationBody<'addWeight'>;
    Reply: OperationReply<'addWeight', 200> | ErrorResponse;
  }>('/addWeight', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: objectContract({
        operationId: 'addWeight',
        summary: 'Add or update a rider weight measurement',
        tag: 'user',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['date', 'weight', 'bodyfatfraction', 'bodyh2ofraction'],
          properties: {
            date: { type: 'string', format: 'date' },
            weight: { type: 'number', minimum: 0 },
            bodyfatfraction: { type: 'number', minimum: 0 },
            bodyh2ofraction: { type: 'number', minimum: 0 },
          },
        },
        properties: {
          date: { type: 'string' },
          weight: { type: ['number', 'string'] },
          bodyfatfraction: { type: ['number', 'string'] },
          bodyh2ofraction: { type: ['number', 'string'] },
        },
        allowNull: true,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification
    const {
      date,
      weight,
      bodyfatfraction,
      bodyh2ofraction,
    } = request.body;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    // Input validation
    if (
      !date ||
      weight == null || bodyfatfraction == null || bodyh2ofraction == null
    ) {
      return reply.status(400).send({ error: 'Missing one or more required fields' });
    }

    // Validate the datetime string (YYYY-MM-DD HH:MM:SS)
    const parsedDate = DateTime.fromFormat(date, 'yyyy-MM-dd');
    if (!parsedDate.isValid) {
      return reply.status(400).send({ error: 'Invalid date format (expected YYYY-MM-DD)' });
    }

    // Convert to ISO format for PostgreSQL
    const isoDate = parsedDate.toISO();

    // Validate numerical fields
    const numericFields = { weight, bodyfatfraction, bodyh2ofraction};
    for (const [field, value] of Object.entries(numericFields)) {
      if (value < 0 || isNaN(value)) {
          return reply.status(400).send({ error: `Invalid value for numeric ${field}` });
      }
    }

    try {
      const weightUpdated = await upsertWeight(fastify, riderId, date, weight, bodyfatfraction, bodyh2ofraction);

      await enqueueWeightCumulativeRefresh(fastify, riderId);
      return reply.status(200).send(weightUpdated.rows.length > 0 ? weightUpdated.rows[0] : null);
    } catch (error) {
        request.log.error({ err: error }, 'Error inserting or updating new weight:');
        reply.status(500).send({ error: 'An error occurred while inserting or updating the weight measurement' });
    }
  });

  fastify.get<{
    Reply: WeightTracker | ErrorResponse;
  }>('/weighttracker', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: objectContract({
        operationId: 'getWeightTracker',
        summary: 'Get weight tracker summary',
        tag: 'user',
        properties: {
          date: { type: 'string' },
          weight: { type: 'number' },
          bodyfatfraction: { type: 'number' },
          bodyh2ofraction: { type: 'number' },
        },
        allowEmptyObject: true,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result: { rows: NonEmptyWeightTracker[] } = await getWeightTrackerData(fastify, riderId);

      // If no rider weight tracking is found, return an empty object
      if (result.rows.length === 0) {
        return reply.code(200).send({} as NonEmptyWeightTracker);
      }

      // Send the rider weight tracker data
      return reply.code(200).send(result.rows[0]);

    } catch (err) {
      request.log.error({ err: err }, 'Database error:');
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.get<{
    Params: { period: string };
    Reply: OperationReply<'getWeightHistory', 200> | ErrorResponse;
  }>('/weight/:period', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getWeightHistory',
        summary: 'Get rider weight history',
        tag: 'user',
        params: idParams('period'),
        properties: {
          date: { type: 'string' },
          weight: { type: 'number' },
          weight7: { type: 'number' },
          weight30: { type: 'number' },
          weight365: { type: 'number' },
          bodyfatfraction: { type: 'number' },
          bodyfatfraction7: { type: 'number' },
          bodyfatfraction30: { type: 'number' },
          bodyfatfraction365: { type: 'number' },
          bodyh2ofraction: { type: 'number' },
          bodyh2ofraction7: { type: 'number' },
          bodyh2ofraction30: { type: 'number' },
          bodyh2ofraction365: { type: 'number' },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification
    const { period } = request.params;

    const rideridtouse = riderIdNumber(riderId);
    if (rideridtouse === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const periodToUse =  (typeof(period) === 'string') ?  period.toLowerCase().trim() :'month';

    try {
      const rows = await getWeightPeriodData(fastify, rideridtouse, periodToUse);
      return reply.code(200).send(rows);

    } catch (err) {
      request.log.error({ err: err }, 'Database error getWeightPeriodData:');
      return reply.code(500).send({ error: 'Database error getWeightPeriodData' });
    }
  });

  fastify.get<{
    Reply: OperationReply<'getAvailableBikes', 200> | ErrorResponse;
  }>('/bikes', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getAvailableBikes',
        summary: 'Get non-retired bikes',
        tag: 'user',
        properties: {
          bikeid: bikeProperties.bikeid,
          bikename: bikeProperties.bikename,
          stravaname: bikeProperties.stravaname,
          isdefault: bikeProperties.isdefault,
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    let query = `Select bikeid, bikename, stravaname, isdefault from bikes where riderid = $1 and retired = 0;`;
    const params = [id]; // Array to store query parameters (starting with riderId)

    try {
      const { rows } = await fastify.pg.query<AvailableBike>(query, params);

      // If no bikes are found, return an empty array
      if (rows.length === 0) {
        return reply.code(200).send([]);
      }

      // Send the filtered rides
      return reply.code(200).send(rows);

    } catch (err) {
      request.log.error({ err: err }, 'Database error:');
      return reply.code(500).send({ error: 'Database error' });
    }
  });
}

module.exports = userWeightRoutes;
