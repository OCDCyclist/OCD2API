import type { FastifyInstance } from 'fastify';
import type { operations } from '../contracts/openapi';

const {
  getReferencePowerLevels,
} = require('../db/repository')('reference');
const { arrayContract, referenceLevelProperties } = require('../contracts/api-schemas');

type ErrorResponse = { error: string };
type ReferenceLevels =
  operations['getReferencePowerLevels']['responses'][200]['content']['application/json'];

async function referenceRoutes(fastify: FastifyInstance) {
  fastify.get<{ Reply: ReferenceLevels | ErrorResponse }>('/reference/categoryLevels', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getReferencePowerLevels',
        summary: 'Get rider power reference levels',
        tag: 'reference',
        properties: referenceLevelProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;

    const id = Number.parseInt(String(riderId), 10);
    if (Number.isNaN(id)) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result: ReferenceLevels | unknown = await getReferencePowerLevels(fastify, id);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }
      return reply.code(200).send(result);
    } catch (err) {
      request.log.error({ err: err }, 'Database error getReferencePowerLevels:');
      return reply.code(500).send({ error: 'Database error getReferencePowerLevels' });
    }
  });
}

module.exports = referenceRoutes;
