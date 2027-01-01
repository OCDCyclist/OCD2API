import type { FastifyInstance } from 'fastify';
import type { operations } from '../contracts/openapi';

const {
  getDashboard,
} = require('../db/repository')('dashboard');
const { dashboardProperties, objectContract } = require('../contracts/api-schemas');

type ErrorResponse = { error: string };
type RiderSummary =
  operations['getRiderSummary']['responses'][200]['content']['application/json'];

async function dashboardRoutes(fastify: FastifyInstance) {
  fastify.get<{ Reply: RiderSummary | ErrorResponse }>('/dashboard/riderSummary', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: objectContract({
        operationId: 'getRiderSummary',
        summary: 'Get rider dashboard summary',
        tag: 'dashboard',
        properties: dashboardProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;

    const id = Number.parseInt(String(riderId), 10);
    if (Number.isNaN(id)) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const dashboard: RiderSummary = await getDashboard(fastify, riderId);

      return reply.code(200).send(dashboard);

    } catch (err) {
      request.log.error({ err: err }, 'Database error:');
      return reply.code(500).send({ error: 'Database error' });
    }
  });
}

module.exports = dashboardRoutes;
