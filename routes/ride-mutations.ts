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

async function rideMutationRoutes(fastify: FastifyInstance) {

  fastify.post('/ride/addRide', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: {
        tags: ['rides'],
        operationId: 'addRide',
        summary: 'Add a ride',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          additionalProperties: false,
          required: [
            'date', 'distance', 'speedAvg', 'speedMax', 'cadence', 'hrAvg',
            'hrMax', 'powerAvg', 'powerMax', 'elevationGain', 'elapsedTime',
            'powerNormalized', 'trainer',
          ],
          properties: {
            date: { type: 'string' },
            distance: { type: 'number', minimum: 0 },
            speedAvg: { type: 'number', minimum: 0 },
            speedMax: { type: 'number', minimum: 0 },
            cadence: { type: 'number', minimum: 0 },
            hrAvg: { type: 'number', minimum: 0 },
            hrMax: { type: 'number', minimum: 0 },
            title: { type: 'string' },
            powerAvg: { type: 'number', minimum: 0 },
            powerMax: { type: 'number', minimum: 0 },
            bikeID: { type: 'integer' },
            stravaID: { type: 'integer' },
            comment: { type: 'string' },
            elevationGain: { type: 'number', minimum: 0 },
            elapsedTime: { type: 'string', pattern: '^\\d{2}:\\d{2}:\\d{2}$' },
            powerNormalized: { type: 'number', minimum: 0 },
            trainer: { type: 'integer', enum: [0, 1] },
          },
        },
        response: {
          201: {
            type: 'object',
            additionalProperties: true,
            required: [
              'rideid', 'riderid', 'date', 'distance', 'speedavg', 'speedmax',
              'cadence', 'hravg', 'hrmax', 'title', 'poweravg', 'powermax',
              'bikeid', 'stravaid', 'comment', 'elevationgain', 'elapsedtime',
              'powernormalized', 'trainer',
            ],
            properties: {
              rideid: { type: 'integer' },
              riderid: { type: 'integer' },
              date: { type: 'string' },
              distance: { type: 'number' },
              speedavg: { type: 'number' },
              speedmax: { type: 'number' },
              cadence: { type: 'number' },
              hravg: { type: 'number' },
              hrmax: { type: 'number' },
              title: { type: 'string' },
              poweravg: { type: 'number' },
              powermax: { type: 'number' },
              bikeid: { type: 'integer', nullable: true },
              stravaid: { type: 'integer', nullable: true },
              comment: { type: 'string', nullable: true },
              elevationgain: { type: 'number' },
              elapsedtime: { type: 'number' },
              powernormalized: { type: 'number' },
              trainer: { type: 'integer' },
            },
          },
          400: { type: 'object', properties: { error: { type: 'string' } } },
          500: { type: 'object', properties: { error: { type: 'string' } } },
        },
      },
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    try {
      const insertedRide = await createRide(
        fastify,
        riderId,
        request.body as operations['addRide']['requestBody']['content']['application/json'],
      );
      await queueRideMetricUpdateSafely(fastify, riderId);
      return reply.status(201).send(insertedRide);
    } catch (error: unknown) {
      if (error instanceof Error && error.name === 'RideValidationError') {
        return reply.status(400).send({ error: error.message });
      }
        request.log.error({ err: error }, 'Error inserting new ride:');
      return reply.status(500).send({ error: 'An error occurred while inserting the ride' });
    }
  });

  fastify.get('/ride/updateMetrics', { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user; // Extracted from the JWT after authentication

    try {

      await queueRideMetricUpdate(fastify, riderId);
      return reply.status(200).send({status: true, message: "Metric update request received.  It may take up to 30 seconds to complete"});
    } catch (error) {
      request.log.error({ err: error }, 'Error updating rider:');
      return reply.status(500).send({ error: 'An error occurred while updating rider metrics' });
    }
  });

  fastify.post('/ride/:rideid/update', {
    preValidation: [fastify.authenticate],
    config: {
      openapi: {
        tags: ['rides'],
        operationId: 'updateRide',
        summary: 'Update ride fields',
        security: [{ bearerAuth: [] }],
        params: idParams('rideid'),
        body: {
          type: 'object',
          additionalProperties: false,
          minProperties: 1,
          properties: {
            date: { type: 'string' },
            distance: { type: ['number', 'string'] },
            speedavg: { type: ['number', 'string'] },
            speedmax: { type: ['number', 'string'] },
            cadence: { type: ['number', 'string'] },
            hravg: { type: ['number', 'string'] },
            hrmax: { type: ['number', 'string'] },
            title: { type: 'string' },
            poweravg: { type: ['number', 'string'] },
            powermax: { type: ['number', 'string'] },
            bikeid: { type: ['integer', 'string'] },
            stravaid: { type: ['integer', 'string'] },
            comment: { type: 'string' },
            elevationgain: { type: ['number', 'string'] },
            elevationloss: { type: ['number', 'string'] },
            elapsedtime: { type: ['number', 'string'] },
            powernormalized: { type: ['number', 'string'] },
            trainer: { type: ['integer', 'string'] },
            tss: { type: ['number', 'string'] },
            intensityfactor: { type: ['number', 'string'] },
          },
        },
        response: {
          200: { ...rideDetailContract.response[200].oneOf[0] },
          500: { type: 'object', properties: { error: { type: 'string' } } },
        },
      },
    },
  }, async (request, reply) => {
    const { riderId } = request.user;
    const { rideid } = request.params as { rideid: string };
    const updates = request.body as operations['updateRide']['requestBody']['content']['application/json'];

    try {
      const result = await updateRideAndQueue(fastify, riderId, rideid, updates);

      return reply.status(200).send(result);
    } catch (error) {
      request.log.error({ err: error }, 'Error updating ride:');
      reply.status(500).send({ error: 'An error occurred while updating the ride' });
    }
  });

  fastify.post('/ride/search',  { preValidation: [fastify.authenticate] }, async (request, reply) => {
    const { riderId } = request.user;

    const id = riderIdNumber(riderId);
    if (id === null) {
      return reply.code(400).send({ error: 'Invalid or missing riderId' });
    }

    try {
      const result = await searchRides(
        fastify,
        riderId,
        request.body as Record<string, string | number | undefined>,
      );

      reply.status(200).send(result);

    } catch (error) {
      request.log.error({ err: error }, 'Error searching for rides:');
      reply.status(500).send({ error: 'An error occurred while searching for rides' });
    }
  });
}

module.exports = rideMutationRoutes;
