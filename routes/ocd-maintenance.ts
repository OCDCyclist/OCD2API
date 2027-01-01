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

async function ocdMaintenanceRoutes(fastify: FastifyInstance) {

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

module.exports = ocdMaintenanceRoutes;
