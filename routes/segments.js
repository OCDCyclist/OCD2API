const { getStarredSegments,
        getSegmentEfforts,
        getSegmentEffortsByDOW,
        getSegmentEffortsByMonth,
} = require('../db/dbQueries');
const {
  arrayContract,
  idParams,
  segmentEffortProperties,
  segmentProperties,
} = require('../contracts/api-schemas');

async function segmentRoutes(fastify, options) {
  // Define the segment routes

  fastify.get('/segment/starred', {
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

    const id = parseInt(riderId, 10);
    if (isNaN(id)) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result = await getStarredSegments(fastify, riderId)

      if (Array.isArray(result)) {
        return reply.code(200).send(result);
      }
      return reply.code(200).send([]);
    } catch (err) {
      console.error('Database error for get_segmentsstrava_data_withtags:', err);
      return reply.code(500).send({ error: 'Database error for get_segmentsstrava_data_withtags' });
    }
  });

  fastify.get('/segment/efforts/:segmentId', {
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

    const id = parseInt(riderId, 10);
    if (isNaN(id)) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const segid = parseInt(segmentId, 10);
    if (isNaN(segid)) {
      return reply.code(400).send({ error: 'Invalid or missing segmentId' });
    }

    try {
      const result = await getSegmentEfforts(fastify, riderId, segid)

      if (Array.isArray(result)) {
        return reply.code(200).send(result);
      }
      return reply.code(200).send([]);
    } catch (err) {
      console.error('Database error for segment efforts:', err);
      return reply.code(500).send({ error: 'Database error for segment efforts' });
    }
  });

  fastify.get('/segment/byDOW', {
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

    const id = parseInt(riderId, 10);
    if (isNaN(id)) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result = await getSegmentEffortsByDOW(fastify, riderId)

      if (Array.isArray(result)) {
        return reply.code(200).send(result);
      }
      return reply.code(200).send([]);
    } catch (err) {
      console.error('Database error for segment efforts by day of week:', err);
      return reply.code(500).send({ error: 'Database error for segment efforts by day of week' });
    }
  });

   fastify.get('/segment/byMonth', {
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

    const id = parseInt(riderId, 10);
    if (isNaN(id)) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result = await getSegmentEffortsByMonth(fastify, riderId)

      if (Array.isArray(result)) {
        return reply.code(200).send(result);
      }
      return reply.code(200).send([]);
    } catch (err) {
      console.error('Database error for segment efforts by month:', err);
      return reply.code(500).send({ error: 'Database error for segment efforts by month' });
    }
  });
}

module.exports = segmentRoutes;
