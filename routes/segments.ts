import type { FastifyInstance } from 'fastify';
import type { operations } from '../contracts/openapi';

const { getStarredSegments,
        getSegmentEfforts,
        getSegmentEffortsByDOW,
        getSegmentEffortsByMonth,
} = require('../db/repository')('segments');
const {
  arrayContract,
  idParams,
  segmentEffortProperties,
  segmentProperties,
} = require('../contracts/api-schemas');

type ErrorResponse = { error: string };
type StarredSegments = operations['getStarredSegments']['responses'][200]['content']['application/json'];
type SegmentEfforts = operations['getSegmentEfforts']['responses'][200]['content']['application/json'];
type SegmentEffortsByDOW = operations['getSegmentEffortsByDOW']['responses'][200]['content']['application/json'];
type SegmentEffortsByMonth = operations['getSegmentEffortsByMonth']['responses'][200]['content']['application/json'];

function riderIdNumber(value: string | number): number | null {
  const result = Number.parseInt(String(value), 10);
  return Number.isNaN(result) ? null : result;
}

async function segmentRoutes(fastify: FastifyInstance) {
  fastify.get<{ Reply: StarredSegments | ErrorResponse }>('/segment/starred', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getStarredSegments',
        summary: 'Get starred segments',
        tag: 'segments',
        properties: segmentProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result: StarredSegments | unknown = await getStarredSegments(fastify, riderId);

      if (Array.isArray(result)) {
        return reply.code(200).send(result);
      }
      return reply.code(200).send([]);
    } catch (err) {
      request.log.error({ err: err }, 'Database error for get_segmentsstrava_data_withtags:');
      return reply.code(500).send({ error: 'Database error for get_segmentsstrava_data_withtags' });
    }
  });

  fastify.get<{
    Params: { segmentId: string };
    Reply: SegmentEfforts | ErrorResponse;
  }>('/segment/efforts/:segmentId', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getSegmentEfforts',
        summary: 'Get efforts for a segment',
        tag: 'segments',
        params: idParams('segmentId'),
        properties: segmentEffortProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { segmentId } = request.params;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const segid = Number.parseInt(segmentId, 10);
    if (Number.isNaN(segid)) {
      return reply.code(400).send({ error: 'Invalid or missing segmentId' });
    }

    try {
      const result: SegmentEfforts | unknown = await getSegmentEfforts(fastify, riderId, segid);

      if (Array.isArray(result)) {
        return reply.code(200).send(result);
      }
      return reply.code(200).send([]);
    } catch (err) {
      request.log.error({ err: err }, 'Database error for segment efforts:');
      return reply.code(500).send({ error: 'Database error for segment efforts' });
    }
  });

  fastify.get<{ Reply: SegmentEffortsByDOW | ErrorResponse }>('/segment/byDOW', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getSegmentEffortsByDOW',
        summary: 'Get segment attempts by day of week',
        tag: 'segments',
        properties: {
          id: { type: 'integer' },
          segmentname: { type: 'string' },
          monday: { type: 'integer' },
          tuesday: { type: 'integer' },
          wednesday: { type: 'integer' },
          thursday: { type: 'integer' },
          friday: { type: 'integer' },
          saturday: { type: 'integer' },
          sunday: { type: 'integer' },
          totalattempts: { type: 'integer' },
          tags: { type: 'string', nullable: true },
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
      const result: SegmentEffortsByDOW | unknown = await getSegmentEffortsByDOW(fastify, riderId);

      if (Array.isArray(result)) {
        return reply.code(200).send(result);
      }
      return reply.code(200).send([]);
    } catch (err) {
      request.log.error({ err: err }, 'Database error for segment efforts by day of week:');
      return reply.code(500).send({ error: 'Database error for segment efforts by day of week' });
    }
  });

  fastify.get<{ Reply: SegmentEffortsByMonth | ErrorResponse }>('/segment/byMonth', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getSegmentEffortsByMonth',
        summary: 'Get segment attempts by month',
        tag: 'segments',
        properties: {
          id: { type: 'integer' },
          segmentname: { type: 'string' },
          january: { type: 'integer' },
          february: { type: 'integer' },
          march: { type: 'integer' },
          april: { type: 'integer' },
          may: { type: 'integer' },
          june: { type: 'integer' },
          july: { type: 'integer' },
          august: { type: 'integer' },
          september: { type: 'integer' },
          october: { type: 'integer' },
          november: { type: 'integer' },
          december: { type: 'integer' },
          totalattempts: { type: 'integer' },
          tags: { type: 'string', nullable: true },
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
      const result: SegmentEffortsByMonth | unknown = await getSegmentEffortsByMonth(fastify, riderId);

      if (Array.isArray(result)) {
        return reply.code(200).send(result);
      }
      return reply.code(200).send([]);
    } catch (err) {
      request.log.error({ err: err }, 'Database error for segment efforts by month:');
      return reply.code(500).send({ error: 'Database error for segment efforts by month' });
    }
  });
}

module.exports = segmentRoutes;
