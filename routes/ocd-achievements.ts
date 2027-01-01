import type { FastifyInstance } from 'fastify';
import type { operations } from '../contracts/openapi';

const {
  getCummulativesByYear,
  getYearAndMonth,
  getYearAndDOW,
  getMonthAndDOM,
  getStreaks_1_day,
  getStreaks_7days200,
  getMilestoness_TenK,
  getOutdoorIndoor,
  getOutdoorIndoorYearMonth,
  getRideDayFractions,
  getRiderCenturies,
  getRiderCenturiesDetail,
} = require('../db/repository')('trends');
const { processExistingRideFile } = require('../processing/processExistingFile');
const {
  enqueueCummulativesRefresh,
  normalizeCummulativesDate,
} = require('../processing/cummulativesQueue');
const {
  arrayContract,
  cumulativeProperties,
  yearMonthProperties,
} = require('../contracts/api-schemas');

type ErrorResponse = { error: string };
type OperationReply<Name extends keyof operations> =
  operations[Name] extends {
    responses: { 200: { content: { 'application/json': infer Reply } } };
  }
    ? Reply
    : never;
type OperationBody<Name extends keyof operations> =
  operations[Name] extends { requestBody: { content: { 'application/json': infer Body } } }
    ? Body
    : never;

function riderIdNumber(value: string | number): number | null {
  const result = Number.parseInt(String(value), 10);
  return Number.isNaN(result) ? null : result;
}

async function ocdAchievementRoutes(fastify: FastifyInstance) {

  fastify.get<{
    Reply: OperationReply<'getOneDayStreaks'> | ErrorResponse;
  }>('/ocds/streaks/1', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getOneDayStreaks',
        summary: 'Get consecutive ride-day streaks',
        tag: 'trends',
        properties: {
          start_date: { type: 'string' },
          end_date: { type: 'string' },
          streak_length: { type: 'integer' },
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
      const result = await getStreaks_1_day(fastify, riderId);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }

      return reply.code(200).send(result);
  } catch (err) {
      request.log.error({ err: err }, 'Database error streaks 1 day:');
      return reply.code(500).send({ error: 'Database error streaks 1 day' });
    }
  });

  fastify.get<{
    Reply: OperationReply<'getSevenDayStreaks'> | ErrorResponse;
  }>('/ocds/streaks/7days200', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getSevenDayStreaks',
        summary: 'Get seven-day riding streaks',
        tag: 'trends',
        properties: {
          start_date: { type: 'string' },
          end_date: { type: 'string' },
          streak_length: { type: 'integer' },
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
      const result = await getStreaks_7days200(fastify, riderId);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }

      return reply.code(200).send(result);
  } catch (err) {
      request.log.error({ err: err }, 'Database error streaks 7days200:');
      return reply.code(500).send({ error: 'Database error streaks 7days200' });
    }
  });

  fastify.get<{
    Reply: OperationReply<'getTenThousandMileMilestones'> | ErrorResponse;
  }>('/ocds/milestones/TenK', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getTenThousandMileMilestones',
        summary: 'Get 10,000-mile milestones',
        tag: 'trends',
        properties: {
          ride_date: { type: 'string' },
          distance_miles: { type: 'number' },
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
      const result = await getMilestoness_TenK(fastify, riderId);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }

      return reply.code(200).send(result);
  } catch (err) {
      request.log.error({ err: err }, 'Database error milestones TenK:');
      return reply.code(500).send({ error: 'Database error milestones TenK' });
    }
  });

  fastify.get<{
    Reply: OperationReply<'getOutdoorIndoorSummary'> | ErrorResponse;
  }>('/ocds/outdoorindoor', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getOutdoorIndoorSummary',
        summary: 'Get yearly indoor and outdoor distance',
        tag: 'trends',
        properties: {
          year: { type: 'integer' },
          distance_outdoor: { type: 'number' },
          distance_indoor: { type: 'number' },
          total_distance: { type: 'number' },
          pct_outdoor: { type: 'number' },
          pct_indoor: { type: 'number' },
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
      const result = await getOutdoorIndoor(fastify, riderId);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }

      return reply.code(200).send(result);
  } catch (err) {
      request.log.error({ err: err }, 'Database error outdoorindoor:');
      return reply.code(500).send({ error: 'Database error outdoorindoor' });
    }
  });

  fastify.get<{
    Reply: OperationReply<'getOutdoorIndoorByMonth'> | ErrorResponse;
  }>('/ocds/outdoorindooryearmonth', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getOutdoorIndoorByMonth',
        summary: 'Get monthly indoor and outdoor distance',
        tag: 'trends',
        properties: {
          year: { type: 'integer' },
          month: { type: 'integer' },
          distance_outdoor: { type: 'number' },
          distance_indoor: { type: 'number' },
          total_distance: { type: 'number' },
          pct_outdoor: { type: 'number' },
          pct_indoor: { type: 'number' },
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
      const result = await getOutdoorIndoorYearMonth(fastify, riderId);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }

      return reply.code(200).send(result);
  } catch (err) {
      request.log.error({ err: err }, 'Database error outdoorindoor:');
      return reply.code(500).send({ error: 'Database error outdoorindoor' });
    }
  });

  fastify.get<{
    Reply: OperationReply<'getRideDayFractions'> | ErrorResponse;
  }>('/ocds/ridedayfractions', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getRideDayFractions',
        summary: 'Get monthly ride-day fractions',
        tag: 'trends',
        properties: {
          year_month: { type: 'string' },
          ride_days_count: { type: 'integer' },
          days_in_month: { type: 'integer' },
          fraction_of_days_with_rides: { type: 'number' },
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
      const result = await getRideDayFractions(fastify, riderId);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }

      return reply.code(200).send(result);
  } catch (err) {
      request.log.error({ err: err }, 'Database error ridedayfractions:');
      return reply.code(500).send({ error: 'Database error ridedayfractions' });
    }
  });

  fastify.get<{
    Reply: OperationReply<'getRiderCenturies'> | ErrorResponse;
  }>('/ocds/centuries', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getRiderCenturies',
        summary: 'Get century ride summaries',
        tag: 'trends',
        properties: {
          year: { type: 'integer' },
          month: { type: 'integer' },
          day: { type: 'integer' },
          total_distance: { type: 'number' },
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
      const result = await getRiderCenturies(fastify, riderId);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }

      return reply.code(200).send(result);
  } catch (err) {
      request.log.error({ err: err }, 'Database error getRiderCenturies:');
      return reply.code(500).send({ error: 'Database error getRiderCenturies' });
    }
  });

  fastify.get<{
    Reply: OperationReply<'getRiderCenturyDetails'> | ErrorResponse;
  }>('/ocds/centuriesdetail', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: require('../contracts/ride-schemas').rideListContract({
        operationId: 'getRiderCenturyDetails',
        summary: 'Get century ride details',
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result = await getRiderCenturiesDetail(fastify, riderId);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }

      return reply.code(200).send(result);
  } catch (err) {
      request.log.error({ err: err }, 'Database error getRiderCenturiesDetail:');
      return reply.code(500).send({ error: 'Database error getRiderCenturiesDetail' });
    }
  });
}

module.exports = ocdAchievementRoutes;
