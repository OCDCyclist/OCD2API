import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { operations } from '../contracts/openapi';

const {
  arrayContract,
  bikeProperties,
  bikeRecordProperties,
  objectContract,
} = require('../contracts/api-schemas');

type BikeSummary = operations['getBikes']['responses'][200]['content']['application/json'][number];
type BikeRecord = operations['addUpdateBike']['responses'][200]['content']['application/json'];
type BikeWrite = operations['addUpdateBike']['requestBody']['content']['application/json'];

type ErrorResponse = { error: string };

type BikeListRoute = {
  Reply: BikeSummary[] | ErrorResponse;
};

type BikeWriteRoute = {
  Body: BikeWrite;
  Reply: BikeRecord | ErrorResponse;
};

function riderIdFromRequest(request: FastifyRequest): number | null {
  const riderId = Number.parseInt(String(request.user.riderId), 10);
  return Number.isNaN(riderId) ? null : riderId;
}

async function gearRoutes(fastify: FastifyInstance) {
  fastify.get<BikeListRoute>('/gear/bikes', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getBikes',
        summary: 'Get rider bikes',
        tag: 'gear',
        properties: bikeProperties,
      }),
    },
  }, async (request, reply) => {
    const id = riderIdFromRequest(request);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const query = `
      Select
        bikeid,
        bikename,
        brand,
        make,
        isdefault,
        retired,
        stravaname,
        stravaid,
        rides,
        distance,
        hours,
        earliest,
        latest
      From
        get_rider_bikes($1);
    `;

    try {
      const { rows } = await fastify.pg.query<BikeSummary>(query, [id]);
      return reply.code(200).send(rows);
    } catch (err) {
      request.log.error({ err: err }, 'Database error get_rider_bikes:');
      return reply.code(500).send({ error: 'Database error get_rider_bikes' });
    }
  });

  fastify.post<BikeWriteRoute>('/gear/addUpdateBike', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: objectContract({
        operationId: 'addUpdateBike',
        summary: 'Add or update a bike',
        tag: 'gear',
        body: {
          type: 'object',
          additionalProperties: false,
          required: [
            'bikeid',
            'bikename',
            'brand',
            'make',
            'isdefault',
            'retired',
          ],
          properties: {
            bikeid: { type: 'integer', minimum: 0 },
            bikename: { type: 'string', minLength: 1 },
            brand: { type: 'string' },
            make: { type: 'string' },
            isdefault: { type: 'boolean' },
            retired: { type: 'boolean' },
            stravaname: { type: ['string', 'null'] },
            stravaid: { type: ['string', 'null'] },
          },
        },
        properties: bikeRecordProperties,
      }),
    },
  }, async (request, reply) => {
    const id = riderIdFromRequest(request);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const {
      bikeid,
      bikename,
      brand,
      make,
      isdefault,
      retired,
      stravaname,
      stravaid,
    } = request.body;

    if (typeof bikeid !== 'number' || bikeid < 0) {
      return reply.code(400).send({ error: 'Invalid bikeid' });
    }
    if (typeof bikename !== 'string' || bikename.trim().length === 0) {
      return reply.code(400).send({ error: 'Invalid bikename' });
    }
    if (typeof brand !== 'string') {
      return reply.code(400).send({ error: 'Invalid brand' });
    }
    if (typeof make !== 'string') {
      return reply.code(400).send({ error: 'Invalid make' });
    }
    if (typeof isdefault !== 'boolean') {
      return reply.code(400).send({ error: 'Invalid isdefault value' });
    }
    if (typeof retired !== 'boolean') {
      return reply.code(400).send({ error: 'Invalid retired value' });
    }
    if (stravaname != null && typeof stravaname !== 'string') {
      return reply.code(400).send({ error: 'Invalid stravaname' });
    }
    if (stravaid != null && typeof stravaid !== 'string') {
      return reply.code(400).send({ error: 'Invalid stravaid' });
    }

    const client = await fastify.pg.connect();
    try {
      await client.query('BEGIN');

      if (isdefault) {
        await client.query(
          'UPDATE bikes SET isdefault = 0 WHERE riderid = $1',
          [id],
        );
      }

      const result = bikeid
        ? await client.query<BikeRecord>(
          `UPDATE bikes
          SET bikename = $1, brand = $2, make = $3, isdefault = $4,
              retired = $5, stravaname = $6, stravaid = $7
          WHERE bikeid = $8 AND riderid = $9
          RETURNING *`,
          [bikename, brand, make, isdefault ? 1 : 0, retired ? 1 : 0, stravaname, stravaid, bikeid, id],
        )
        : await client.query<BikeRecord>(
          `INSERT INTO bikes (riderid, bikename, brand, make, isdefault, retired, stravaname, stravaid)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
          RETURNING *`,
          [id, bikename, brand, make, isdefault ? 1 : 0, retired ? 1 : 0, stravaname, stravaid],
        );

      await client.query('COMMIT');
      return reply.send(result.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      fastify.log.error(err);
      return reply.code(500).send({ error: 'Failed to upsert bike' });
    } finally {
      client.release();
    }
  });
}

module.exports = gearRoutes;
