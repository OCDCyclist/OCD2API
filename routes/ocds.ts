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

async function ocdRoutes(fastify: FastifyInstance) {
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
        console.error('Database error cummulatives:', err);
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
        console.error('Database error:', err);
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
        console.error('Database error:', err);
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
      console.error('Database error monthanddom:', err);
      return reply.code(500).send({ error: 'Database error monthanddom' });
    }
  });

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
      console.error('Database error streaks 1 day:', err);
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
      console.error('Database error streaks 7days200:', err);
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
      console.error('Database error milestones TenK:', err);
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
      console.error('Database error outdoorindoor:', err);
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
      console.error('Database error outdoorindoor:', err);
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
      console.error('Database error ridedayfractions:', err);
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
      console.error('Database error getRiderCenturies:', err);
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
      console.error('Database error getRiderCenturiesDetail:', err);
      return reply.code(500).send({ error: 'Database error getRiderCenturiesDetail' });
    }
  });

  fastify.post<{
    Body: OperationBody<'refreshCumulativeMetrics'>;
    Reply: operations['refreshCumulativeMetrics']['responses'][202]['content']['application/json'] | ErrorResponse;
  }>('/ocds/refresh/cummulatives', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: {
        tags: ['trends'],
        operationId: 'refreshCumulativeMetrics',
        summary: 'Queue cumulative metric refresh',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['date'],
          properties: { date: { type: 'string' } },
        },
        response: {
          202: {
            type: 'object',
            additionalProperties: false,
            required: ['cumulativesQueued', 'dateFrom', 'metricsUpdated'],
            properties: {
              cumulativesQueued: { type: 'boolean' },
              dateFrom: { type: 'string' },
              metricsUpdated: { type: 'boolean' },
            },
          },
          400: { type: 'object', properties: { error: { type: 'string' } } },
          500: { type: 'object', properties: { error: { type: 'string' } } },
        },
      },
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { date } = (request.body ?? {}) as Partial<OperationBody<'refreshCumulativeMetrics'>>;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const dateFrom = normalizeCummulativesDate(date);
    if (!dateFrom) {
      return reply.code(400).send({ error: 'A valid date is required (YYYY-MM-DD or MM/DD/YYYY)' });
    }

    try {
      await enqueueCummulativesRefresh(fastify, id, dateFrom);
      const updaterideMetrics = 'CALL public.updateAllRiderMetrics($1)';
      await fastify.pg.query(updaterideMetrics, [id]);

      return reply.code(202).send({
        cumulativesQueued: true,
        dateFrom,
        metricsUpdated: true,
      });
    } catch (err) {
      request.log.error({ err, riderId: id, dateFrom }, 'Error queuing cummulatives refresh');
      return reply.code(500).send({ error: 'Unable to queue cummulatives refresh' });
    }
  });

  fastify.post<{
    Body: { filename?: string };
    Reply: { filename: typeof processExistingRideFile; reprocessed: boolean } | ErrorResponse;
  }>('/ocds/reprocess/filename',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { filename } = request.body;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    if ( !filename ) {
      return reply.status(400).send({ error: 'Filename value is not provided' });
    }

    await processExistingRideFile(fastify, filename);
    return reply.code(200).send( { "filename": processExistingRideFile, "reprocessed": true} );
  });
}

module.exports = ocdRoutes;
