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

async function rideCalculationRoutes(fastify: FastifyInstance) {

  fastify.get('/ride/metricsbinary/:rideid',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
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
      const result = await getRideMetricsBinaryDetail(fastify, riderId, rideidValid);
      return reply.code(200).send(result);

    } catch (err) {
      request.log.error({ err: err }, 'Database error retrieving ride metrics binary:');
      return reply.code(500).send({ error: 'Database error retrieving ride metrics binary' });
    }
  });

  fastify.get('/ride/powercurve/:rideid',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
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
      const result = await calculatePowerCurve(fastify, riderId, rideidValid);
      return reply.code(200).send({updates: result});
    } catch (err) {
      request.log.error({ err: err }, 'Database error calculating ride power curve:');
      return reply.code(500).send({ error: 'Database error calculating ride power curve' });
    }
  });

  fastify.get('/ride/powercurve/refresh/:year',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { year } = request.params as { year: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const yearToRefresh = parseInt(year, 10);
    if (isNaN(yearToRefresh) || yearToRefresh < 2000 || yearToRefresh > 2100) {
      return reply.code(400).send({ error: 'Invalid or missing year' });
    }

    try {
      const result = await refreshPowerCurveForYear(fastify, riderId, yearToRefresh);
      return reply.code(200).send({updates: result});
    } catch (err) {
      request.log.error({ err: err }, `Database error refreshing ride power curve for year: ${yearToRefresh}:`);
      return reply.code(500).send({ error: `Database error refreshing ride power curve for year: ${yearToRefresh}:` });
    }
  });

  fastify.get('/ride/powercurve/calculate/:year',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { year } = request.params as { year: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const yearToRefresh = parseInt(year, 10);
    if (isNaN(yearToRefresh) || yearToRefresh < 2000 || yearToRefresh > 2100) {
      return reply.code(400).send({ error: 'Invalid or missing year' });
    }

    try {
      const result = await refreshPowerCurveForYear(fastify, riderId, yearToRefresh);
      return reply.code(200).send({updates: result});
    } catch (err) {
      request.log.error({ err: err }, `Database error refreshing ride power curve for year: ${yearToRefresh}:`);
      return reply.code(500).send({ error: `Database error refreshing ride power curve for year: ${yearToRefresh}:` });
    }
  });

  fastify.get('/ride/download/:rideid',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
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
      const csv = await exportRideCsv(fastify, riderId, rideidValid);

      // Set headers for download
      reply.header('Content-Type', 'text/csv');
      reply.header('Content-Disposition', `attachment; filename=ride_${rideidValid}.csv`);
      return reply.send(csv);
    } catch (err) {
      request.log.error({ err: err }, 'Database error retrieving ride detail data');
      return reply.code(500).send({ error: 'Database error retrieving ride detail data' });
    }
  });

  fastify.get('/ride/boundingbox/:rideid',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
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
      const result = await calculateRideBoundingBoxForRideId(fastify, riderId, rideidValid);
      return reply.code(200).send({updates: result});
    } catch (err) {
      request.log.error({ err: err }, 'Database error calculating ride bounding box:');
      return reply.code(500).send({ error: 'Database error calculating ride bounding box' });
    }
  });

  fastify.get('/ride/boundingbox/calculate/:year',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { year } = request.params as { year: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const yearToRefresh = parseInt(year, 10);
    if (isNaN(yearToRefresh) || yearToRefresh < 2000 || yearToRefresh > 2100) {
      return reply.code(400).send({ error: 'Invalid or missing year' });
    }

    try {
      const result = await calculateRideBoundingBoxForYear(fastify, riderId, yearToRefresh);
      return reply.code(200).send({updates: result});
    } catch (err) {
      request.log.error({ err: err }, `Database error updating ride bounding box for year: ${yearToRefresh}:`);
      return reply.code(500).send({ error: `${errorMessage(err)}` });
    }
  });

  fastify.get('/ride/fractalDimension/:rideid',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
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
      const result = await calculatFractalDimensionForRideId(fastify, riderId, rideidValid);
      return reply.code(200).send({updates: result});
    } catch (err) {
      request.log.error({ err: err }, 'Database error calculating ride fractal dimension:');
      return reply.code(500).send({ error: 'Database error calculating ride fractal dimension' });
    }
  });

  fastify.get('/ride/fractalDimension/calculate/:year',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;
    const { year } = request.params as { year: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const yearToRefresh = parseInt(year, 10);
    if (isNaN(yearToRefresh) || yearToRefresh < 2000 || yearToRefresh > 2100) {
      return reply.code(400).send({ error: 'Invalid or missing year' });
    }

    try {
      const result = await calculateRideFractalDimensionForYear(fastify, riderId, yearToRefresh);
      return reply.code(200).send({updates: result});
    } catch (err) {
      request.log.error({ err: err }, `Database error updating ride bounding box for year: ${yearToRefresh}:`);
      return reply.code(500).send({ error: `${errorMessage(err)}` });
    }
  });

  fastify.get('/ride/getSimilarRides/route/:rideid', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: rideListContract({
        operationId: 'getSimilarRidesByRoute',
        summary: 'Get rides with similar routes',
        params: {
          type: 'object',
          required: ['rideid'],
          properties: { rideid: { type: 'string' } },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { rideid } = request.params as { rideid: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const rideidValue = parseInt(rideid, 10);

    if (!rideidValue) {
      return reply.code(400).send({ error: 'Invalid or missing rideid' });
    }

    try {
      const result = await getRidesWithSimilarRoutes(fastify, id, rideidValue);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }
      return reply.code(200).send(result);
    } catch (err) {
      request.log.error({ err: err }, 'Database error:');
      return reply.code(500).send({ error: 'Database error' });
    }
  });

  fastify.get('/ride/getSimilarRides/effort/:rideid', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: rideListContract({
        operationId: 'getSimilarRidesByEffort',
        summary: 'Get rides with similar efforts',
        params: {
          type: 'object',
          required: ['rideid'],
          properties: { rideid: { type: 'string' } },
        },
      }),
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { rideid } = request.params as { rideid: string };

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    const rideidValue = parseInt(rideid, 10);

    if (!rideidValue) {
      return reply.code(400).send({ error: 'Invalid or missing rideid' });
    }

    try {
      const result = await getRidesWithSimilarEfforts(fastify, id, rideidValue);

      if (!Array.isArray(result)) {
        return reply.code(200).send([]);
      }
      return reply.code(200).send(result);
    } catch (err) {
      request.log.error({ err: err }, 'Database error:');
      return reply.code(500).send({ error: 'Database error' });
    }
  });
}

module.exports = rideCalculationRoutes;
