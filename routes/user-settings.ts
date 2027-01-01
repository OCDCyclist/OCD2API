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

async function userSettingsRoutes(fastify: FastifyInstance) {

  fastify.get<{
    Reply: OperationReply<'getUserSettings', 200> | ErrorResponse;
  }>('/user/settings', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getUserSettings',
        summary: 'Get rider settings history',
        tag: 'user',
        properties: settingProperties,
        allowNull: true,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    let query = `
        Select
          riderid,
          property,
          date,
          propertyvaluestring,
          propertyvalue
        from
          riderpropertyvalues
        where
          riderid = $1
        order by
          property,
          date;`;

    const params = [riderId];

    try {
      const { rows } = await fastify.pg.query<UserSetting>(query, params);
      return reply.code(200).send(rows);
    } catch (err) {
      request.log.error({ err: err }, 'Database error retrieving settings:');
      return reply.code(500).send({ error: 'Database error retrieving settings' });
    }
  });

  fastify.post<{
    Body: OperationBody<'addUserSettingValue'>;
    Reply: OperationReply<'addUserSettingValue', 200> | ErrorResponse | null;
  }>('/user/addUserSettingValue', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: objectContract({
        operationId: 'addUserSettingValue',
        summary: 'Add a rider setting value',
        tag: 'user',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['property', 'value'],
          properties: {
            property: { type: 'string' },
            value: { anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'null' }] },
          },
        },
        properties: settingProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { property, value } = request.body;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const insertDate = new Date().toISOString().slice(0, 10);
    const query = `
      INSERT INTO riderpropertyvalues (riderid, property, propertyvalue, propertyvaluestring, date)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *`;

    let params;
    if (value === null || value === '' || isNaN(Number(value))) {
      params = [riderId, property, null, value, insertDate];
    } else {
      params = [riderId, property, Number(value), null, insertDate];
    }

    try {
      const { rows } = await fastify.pg.query<UserSetting>(query, params);
      return rows.length > 0 ? reply.code(200).send(rows[0]) :  null;
    } catch (err) {
      request.log.error({ err: err }, 'Database error addUserSettingValue:');
      return reply.code(500).send({ error: 'Database error addUserSettingValue' });
    }
  });

  fastify.get<{
    Reply: OperationReply<'getUserGoals', 200> | ErrorResponse;
  }>('/user/goals', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getUserGoals',
        summary: 'Get rider goals',
        tag: 'user',
        properties: goalProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    let query = `
      Select
        ridergoalid,
        goalid,
        case when goalid = 0 then 'distance'  when goalid = 1 then 'time' else 'unknown' end as type,
        week,
        month,
        year
      from
        ridergoals
      where
        riderid = $1
      order by
        goalid;
    `;

    const params = [riderId];

    try {
      const { rows } = await fastify.pg.query<UserGoal>(query, params);
      return reply.code(200).send(rows);
    } catch (err) {
      request.log.error({ err: err }, 'Database error retrieving goals:');
      return reply.code(500).send({ error: 'Database error retrieving goals' });
    }
  });

  fastify.post<{
    Body: OperationBody<'addUpdateGoal'>;
    Reply: OperationReply<'addUpdateGoal', 200> | ErrorResponse;
  }>('/user/addUpdateGoal', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: objectContract({
        operationId: 'addUpdateGoal',
        summary: 'Add or update a rider goal',
        tag: 'user',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['ridergoalid', 'goalid', 'week', 'month', 'year'],
          properties: {
            ridergoalid: { type: 'integer' },
            goalid: { type: 'integer', minimum: 0 },
            week: { type: 'number', minimum: 0 },
            month: { type: 'number', minimum: 0 },
            year: { type: 'number', minimum: 0 },
          },
        },
        properties: {
          ridergoalid: { type: 'integer' },
          riderid: { type: 'integer' },
          goalid: { type: 'integer' },
          week: { type: 'number' },
          month: { type: 'number' },
          year: { type: 'number' },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const {
      ridergoalid,
      goalid,
      week,
      month,
      year
    } = request.body;

    if( typeof goalid !== 'number' || goalid < 0) {
      return reply.code(400).send({ error: 'Invalid goalid' });
    }

    if( typeof week !== 'number' || week < 0) {
      return reply.code(400).send({ error: 'Invalid week value' });
    }

    if( typeof month !== 'number' || month < 0) {
      return reply.code(400).send({ error: 'Invalid month value' });
    }

    if( typeof year !== 'number' || year < 0) {
      return reply.code(400).send({ error: 'Invalid year value' });
    }

    const client = await fastify.pg.connect();
    try {
      await client.query('BEGIN');

      let result;
      if (ridergoalid > 0) {
        // Update existing
        result = await client.query<SavedGoal>(
          `UPDATE ridergoals
          SET goalid = $2, week = $3, month = $4, year = $5
          WHERE ridergoalid = $1 AND riderid = $6
          RETURNING *`,
          [ridergoalid, goalid, week, month, year, riderId]
        );
      } else {
        // Insert new
        result = await client.query<SavedGoal>(
          `INSERT INTO ridergoals ([goalid, week, month, year, riderId)
          VALUES ($1, $2, $3, $4, $5)
          RETURNING *`,
          [goalid, week, month, year, riderId]
        );
      }

      await client.query('COMMIT');
      return reply.send(result.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      fastify.log.error(err);
      return reply.code(500).send({ error: 'Failed to upsert ridergoals' });
    } finally {
      client.release();
    }
  });
}

module.exports = userSettingsRoutes;
