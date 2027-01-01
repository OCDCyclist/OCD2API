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

async function ocdAggregateRoutes(fastify: FastifyInstance) {

  fastify.get<{
    Querystring: { years?: string };
    Reply: OperationReply<'getCumulativeMetrics'> | ErrorResponse;
  }>('/ocds/cummulatives', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getCumulativeMetrics',
        summary: 'Get cumulative rider metrics',
        tag: 'trends',
        querystring: {
          type: 'object',
          properties: { years: { type: 'string' } },
        },
        properties: cumulativeProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification
    const years = request.query.years ? request.query.years.split(',').map(Number) : [];

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result = await getCummulativesByYear(fastify, riderId, years);
      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }

      return reply.code(200).send(result);

      } catch (err) {
        request.log.error({ err: err }, 'Database error cummulatives:');
        return reply.code(500).send({ error: 'Database error cummulatives' });
      }
    }
  );

  fastify.get<{
    Reply: OperationReply<'getYearAndMonthMetrics'> | ErrorResponse;
  }>('/ocds/yearandmonth', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getYearAndMonthMetrics',
        summary: 'Get metrics grouped by year and month',
        tag: 'trends',
        properties: yearMonthProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification

      const id = riderIdNumber(riderId);
      if (id === null) {
        return reply.code(400).send({ error: 'Invalid or missing riderId' });
      }

      try {
        const result = await getYearAndMonth(fastify, riderId);

        if (!Array.isArray(result)) {
          return reply.code(200).send([]);
        }

        return reply.code(200).send(result);
      } catch (err) {
        request.log.error({ err: err }, 'Database error:');
        return reply.code(500).send({ error: 'Database error' });
      }
  });

  fastify.get<{
    Reply: OperationReply<'getYearAndDayOfWeekMetrics'> | ErrorResponse;
  }>('/ocds/yearanddow', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getYearAndDayOfWeekMetrics',
        summary: 'Get metrics grouped by year and day of week',
        tag: 'trends',
        properties: {
          year: { type: 'integer' },
          distancemonday: { type: 'number' },
          distancetuesday: { type: 'number' },
          distancewednesday: { type: 'number' },
          distancethursday: { type: 'number' },
          distancefriday: { type: 'number' },
          distancesaturday: { type: 'number' },
          distancesunday: { type: 'number' },
          distance: { type: 'number' },
          elevationgainmonday: { type: 'number' },
          elevationgaintuesday: { type: 'number' },
          elevationgainwednesday: { type: 'number' },
          elevationgainthursday: { type: 'number' },
          elevationgainfriday: { type: 'number' },
          elevationgainsaturday: { type: 'number' },
          elevationgainsunday: { type: 'number' },
          elevationgain: { type: 'number' },
          elapsedtimemonday: { type: 'number' },
          elapsedtimetuesday: { type: 'number' },
          elapsedtimewednesday: { type: 'number' },
          elapsedtimethursday: { type: 'number' },
          elapsedtimefriday: { type: 'number' },
          elapsedtimesaturday: { type: 'number' },
          elapsedtimesunday: { type: 'number' },
          elapsedtime: { type: 'number' },
          hraveragemonday: { type: 'number' },
          hraveragetuesday: { type: 'number' },
          hraveragewednesday: { type: 'number' },
          hraveragethursday: { type: 'number' },
          hraveragefriday: { type: 'number' },
          hraveragesaturday: { type: 'number' },
          hraveragesunday: { type: 'number' },
          hraverage: { type: 'number' },
          poweraveragemonday: { type: 'number' },
          poweraveragetuesday: { type: 'number' },
          poweraveragewednesday: { type: 'number' },
          poweraveragethursday: { type: 'number' },
          poweraveragefriday: { type: 'number' },
          poweraveragesaturday: { type: 'number' },
          poweraveragesunday: { type: 'number' },
          poweraverage: { type: 'number' },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification

      const id = riderIdNumber(riderId);
      if (id === null) {
        return reply.code(400).send({ error: 'Invalid or missing riderId' });
      }

      try {
        const result = await getYearAndDOW(fastify, riderId);

        if (!Array.isArray(result)) {
          return reply.code(200).send([]);
        }

        return reply.code(200).send(result);
      } catch (err) {
        request.log.error({ err: err }, 'Database error:');
        return reply.code(500).send({ error: 'Database error' });
      }
  });

  fastify.get<{
    Reply: OperationReply<'getMonthAndDayOfMonthMetrics'> | ErrorResponse;
  }>('/ocds/monthanddom', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getMonthAndDayOfMonthMetrics',
        summary: 'Get metrics grouped by month and day of month',
        tag: 'trends',
        properties: {
          riderid: { type: 'integer' },
          dom: { type: 'integer' },
          distance: { type: 'number' },
          elevationgain: { type: 'number' },
          elapsedtime: { type: 'number' },
          hraverage: { type: 'number' },
          poweraverage: { type: 'number' },
          ...Object.fromEntries([
            'jan', 'feb', 'mar', 'apr', 'may', 'jun',
            'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
          ].flatMap((month) => [
            [`distance${month}`, { type: 'number' }],
            [`elevationgain${month}`, { type: 'number' }],
            [`elapsedtime${month}`, { type: 'number' }],
            [`hraverage${month}`, { type: 'number' }],
            [`poweraverage${month}`, { type: 'number' }],
          ])),
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result = await getMonthAndDOM(fastify, riderId);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }

      return reply.code(200).send(result);
  } catch (err) {
      request.log.error({ err: err }, 'Database error monthanddom:');
      return reply.code(500).send({ error: 'Database error monthanddom' });
    }
  });
}

module.exports = ocdAggregateRoutes;
