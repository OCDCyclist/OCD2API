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

async function userTagRoutes(fastify: FastifyInstance) {

  fastify.get<{
    Reply: OperationReply<'getUserTags', 200> | ErrorResponse;
  }>('/user/tags', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getUserTags',
        summary: 'Get rider tags',
        tag: 'user',
        properties: {
          name: { type: 'string' },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const tags = await getTags(fastify, riderId);
      return reply.code(200).send(tags);

    } catch (error) {
      request.log.error({ err: error }, `Error retrieving tags for riderid ${riderId}: `);
      return reply.code(500).send({ error: `Error retrieving tags for riderid ${riderId}: ${errorMessage(error)}}` });
    }
  });

  fastify.post<{
    Body: OperationBody<'addTag'>;
    Reply: OperationReply<'addTag', 200> | ErrorResponse;
  }>('/user/addTag', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: objectContract({
        operationId: 'addTag',
        summary: 'Add or update a rider tag',
        tag: 'user',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'description'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 30 },
            description: { type: 'string', maxLength: 255 },
          },
        },
        properties: {
          tagid: { type: 'integer' },
          riderid: { type: 'integer' },
          name: { type: 'string' },
          description: { type: 'string' },
        },
        allowNull: true,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification
    const {
      name,
      description
    } = request.body;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    // Input validation
    if (
      name === null || description === null
    ) {
      return reply.status(400).send({ error: 'Missing one or more required fields' });
    }

    const invalidItems = [];
    // Validate the name is populated and description is at least a blank string
    if ( typeof(name) !== 'string' || name.trim().length === 0 || name.trim().length > 30) {
      invalidItems.push('Please provide a valid tag name')
    }
    if ( typeof(description) !== 'string' || description.trim().length > 255 ) {
      invalidItems.push('Please provide a description shorter than 255 characters or blank if not required')
    }

    if(invalidItems.length > 0){
      return reply.status(400).send({ error: invalidItems.join(', ') });
    }

    try {
      const tag = await addTag(fastify, riderId, name, description);
      return reply.code(200).send(tag.rows.length > 0 ? tag.rows[0] : null);

    } catch (error) {
      request.log.error({ err: error }, `Error adding tag for riderid ${riderId}: `);
      return reply.code(500).send({ error: `Error adding tag for riderid ${riderId}: ${errorMessage(error)}` });
    }

  });

  fastify.post<{
    Body: OperationBody<'saveTagAssignments'>;
    Reply: OperationReply<'saveTagAssignments', 200> | null | ErrorResponse;
  }>('/user/saveTagAssignments', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'saveTagAssignments',
        summary: 'Replace tags assigned to a location',
        tag: 'user',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['locationId', 'assignmentId', 'tags'],
          properties: {
            locationId: { type: 'integer' },
            assignmentId: { type: 'integer' },
            tags: { type: 'array', items: { type: 'string', minLength: 1 } },
          },
        },
        properties: {
          success: { type: 'boolean' },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification
    const {
      locationId,
      assignmentId,
      tags
    } = request.body;

    if (!isRiderId(riderId)) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    if (!isLocationId(locationId)) {
      return reply.code(400).send({ error: 'Invalid or missing locationId' });
    }

    if (!isAssignmentId(assignmentId)) {
      return reply.code(400).send({ error: 'Invalid or missing locationId' });
    }

    if (!isValidTagArray(tags)) {
      return reply.code(400).send({ error: 'Tags must be an array of strings' });
    }

    try {
      const tagsAdded = await assignTags(fastify, riderId, locationId, assignmentId, tags);
      return reply.code(200).send(tagsAdded.rows.length > 0 ? tagsAdded.rows : null);
    } catch (error) {
        request.log.error({ err: error }, `Error adding tag for riderid ${riderId}: `);
        return reply.code(500).send({ error: `Error adding tag for riderid ${riderId}: ${errorMessage(error)}` });
    }
  });

  fastify.delete<{
    Body: { name: unknown };
    Reply: { statusCode: number; message?: string; details?: unknown } | ErrorResponse;
  }>('/user/removeTag',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const {
      name
    } = request.body;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const invalidItems = [];
    // Validate the name is populated.
    if ( typeof(name) !== 'string' || name.trim().length === 0 || name.trim().length > 30) {
      invalidItems.push('Please provide a valid tag name that you want to delete')
    }

    if(invalidItems.length > 0){
      return reply.status(400).send({ error: invalidItems.join(', ') });
    }

    try {
      const result = await removeTag(fastify, riderId, name);

      return reply.code(200).send(result);

    } catch (error) {
      request.log.error({ err: error }, `Error adding tag for riderid ${riderId}: `);
      return reply.code(500).send({ error: `Error adding tag for riderid ${riderId}: ${errorMessage(error)}` });
    }

  });
}

module.exports = userTagRoutes;
