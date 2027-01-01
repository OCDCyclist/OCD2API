import type { FastifyInstance } from 'fastify';
import type { operations } from '../contracts/openapi';

const { DateTime } = require('luxon');
const fs = require('node:fs');
const path = require('node:path');
const rideServicePath = fs.existsSync(path.join(__dirname, '..', 'services', 'ride-service.ts'))
  ? '../services/ride-service.ts'
  : '../services/ride-service';
const {
  getRidesLastMonth,
  getRidesHistory,
  getRidesByDate,
  getRidesByYearMonth,
  getRidesByYearMonthDayOfMonth,
  getRidesByYearDOW,
  getRidesByDOMMonth,
  getRideById,
  getLookback,
  getRideMetricsById,
  getRideHRR,
  getRideMatchesById,
  getRidesByDateRange,
  getRideMetricsBinaryDetail,
  getRidesWithSimilarRoutes,
  getRidesWithSimilarEfforts,
  getRidesByYearTrainer,
} = require('../db/repository')('rides');
const { getSegmentEffortsByRideID } = require('../db/repository')('segments');
const {
  calculatePowerCurve,
  refreshPowerCurveForYear,
  calculateRideBoundingBoxForRideId,
  calculateRideBoundingBoxForYear,
  calculatFractalDimensionForRideId,
  calculateRideFractalDimensionForYear,
} = require('../db/repository')('calculations');
const {
  RideValidationError,
  createRide,
  exportRideCsv,
  queueRideMetricUpdate,
  queueRideMetricUpdateSafely,
  searchRides,
  updateRideAndQueue,
} = require(rideServicePath);


const { isValidYear, isValidDate } = require('../utility/general');
const { parseBoolean } = require('../utility/general');
const { rideDetailContract, rideListContract, rideMetricsContract } = require('../contracts/ride-schemas');
const {
  arrayContract,
  hrrProperties,
  idParams,
  matchProperties,
  rideSegmentEffortProperties,
} = require('../contracts/api-schemas');

type ErrorResponse = { error: string };

function riderIdNumber(value: string | number): number | null {
  const result = Number.parseInt(String(value), 10);
  return Number.isNaN(result) ? null : result;
}

function routeId(value: string): number | null {
  const result = Number.parseInt(value, 10);
  return Number.isNaN(result) ? null : result;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function rideDetailRoutes(fastify: FastifyInstance) {

  fastify.get('/ride/:rideid', {
    preValidation: [fastify.authenticate],
    schema: {
      tags: ['rides'],
      operationId: 'getRideById',
      summary: 'Get ride details',
      security: [{ bearerAuth: [] }],
    },
    config: { openapi: rideDetailContract },
  }, async (request, reply) => {
    const { riderId } = request.user;  // request.user is populated after JWT verification
    const { rideid } = request.params as { rideid: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result = await getRideById(fastify, riderId, rideid);
      return reply.code(200).send(result);

    } catch (err) {
      request.log.error({ err: err }, 'Database error:');
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.get('/ride/segments/:rideid', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getRideSegmentEfforts',
        summary: 'Get segment efforts for a ride',
        tag: 'rides',
        params: idParams('rideid'),
        properties: rideSegmentEffortProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { rideid } = request.params as { rideid: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const rideidToUse = parseInt(rideid, 10);
    if (isNaN(rideidToUse)) {
      return reply.code(400).send({ error: 'Invalid or missing rideid' });
    }

    try {
      const result = await getSegmentEffortsByRideID(fastify, id, rideidToUse);
      return reply.code(200).send(result);

    } catch (err) {
      request.log.error({ err: err }, 'Database error getSegmentEffortsByRideID:');
      return reply.code(500).send({ error: 'Database error getSegmentEffortsByRideID' });
    }
  });

  fastify.get('/ride/lookback',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result = await getLookback(fastify, riderId);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }

      return reply.code(200).send(result);
    } catch (err) {
      request.log.error({ err: err }, 'Database error:');
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.get('/ride/metrics/:rideid', {
    preValidation: [fastify.authenticate],
    schema: {
      tags: ['rides'],
      operationId: 'getRideMetricsById',
      summary: 'Get ride metrics',
      security: [{ bearerAuth: [] }],
    },
    config: { openapi: rideMetricsContract },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { rideid } = request.params as { rideid: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const rideidValid = parseInt(rideid, 10);
    if (isNaN(rideidValid)) {
      return reply.code(400).send({ error: 'Invalid or missing rideid' });
    }

    try {
      const result = await getRideMetricsById(fastify, riderId, rideidValid);
      return reply.code(200).send(result);

    } catch (err) {
      request.log.error({ err: err }, 'Database error retrieving ride metrics:');
      return reply.code(500).send({ error: 'Database error retrieving ride metrics' });
    }
  });

  fastify.get('/ride/matches/:rideid', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getRideMatches',
        summary: 'Get power matches for a ride',
        tag: 'rides',
        params: idParams('rideid'),
        properties: matchProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { rideid } = request.params as { rideid: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const rideidValid = parseInt(rideid, 10);
    if (isNaN(rideidValid)) {
      return reply.code(400).send({ error: 'Invalid or missing rideid' });
    }

    try {
      const result = await getRideMatchesById(fastify, riderId, rideidValid);
      return reply.code(200).send(result);

    } catch (err) {
      request.log.error({ err: err }, 'Database error retrieving ride getRideMatchesById:');
      return reply.code(500).send({ error: 'Database error retrieving ride getRideMatchesById' });
    }
  });

  fastify.get('/ride/hrr/:rideid', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: arrayContract({
        operationId: 'getRideHrr',
        summary: 'Get heart-rate recovery metrics for a ride',
        tag: 'rides',
        params: idParams('rideid'),
        properties: hrrProperties,
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { rideid } = request.params as { rideid: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const rideidValid = parseInt(rideid, 10);
    if (isNaN(rideidValid)) {
      return reply.code(400).send({ error: 'Invalid or missing rideid' });
    }

    try {
      const result = await getRideHRR(fastify, riderId, rideidValid);
      return reply.code(200).send(result);

    } catch (err) {
      request.log.error({ err: err }, 'Database error retrieving ride hrr data:');
      return reply.code(500).send({ error: 'Database error retrieving ride hrr data' });
    }
  });
}

module.exports = rideDetailRoutes;
